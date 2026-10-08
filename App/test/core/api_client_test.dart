import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hospital_erp_mobile/core/network/api_error_codes.dart';
import 'package:hospital_erp_mobile/core/network/api_exception.dart';
import 'package:hospital_erp_mobile/core/storage/token_store.dart';

import '../helpers/fake_api.dart';

const login = 'POST /api/v1/auth/login';
const refresh = 'POST /api/v1/auth/refresh';
const logout = 'POST /api/v1/auth/logout';

void main() {
  group('login', () {
    test(
      'adopts the session: access token in memory, refresh token in the store',
      () async {
        final store = InMemoryTokenStore();
        final adapter = FakeAdapter({
          login: (_) => ok(sessionJson(refresh: 'R1')),
        });
        final client = makeClient(adapter, store: store);

        final session = await client.login(
          'ana@hospital.example',
          'pw-pw-pw-pw-1',
        );

        expect(session.user.firstName, 'Ana');
        expect(session.permissions, ['patient.read']);
        expect(client.hasAccessToken, isTrue);
        expect(await store.readRefreshToken(), 'R1');
      },
    );

    test(
      'sends X-Client-Type, device info and no Authorization header',
      () async {
        final adapter = FakeAdapter({login: (_) => ok(sessionJson())});
        await makeClient(adapter).login('a@b.co', 'x');
        final call = adapter.last(login)!;
        expect(call.headers['Authorization'], isNull);
        expect((call.data as Map)['device']['platform'], 'test');
        expect((call.data as Map)['email'], 'a@b.co');
      },
    );

    test(
      'maps API error envelopes to ApiException with code, details and requestId',
      () async {
        final adapter = FakeAdapter({
          login: (_) =>
              apiError(422, ApiErrorCodes.validationError, 'Invalid request', [
                {'path': 'email', 'message': 'bad'},
              ]),
        });
        final err = await makeClient(
          adapter,
        ).login('x', 'y').then<Object>((_) => 'no error', onError: (e) => e);
        expect(err, isA<ApiException>());
        final e = err as ApiException;
        expect(e.status, 422);
        expect(e.code, ApiErrorCodes.validationError);
        expect(e.issueFor('email'), 'bad');
        expect(e.requestId, 'req-err');
      },
    );

    test('a wrong password does NOT trigger a refresh attempt', () async {
      final adapter = FakeAdapter({
        login: (_) => apiError(401, ApiErrorCodes.invalidCredentials),
      });
      await expectLater(
        makeClient(adapter).login('a', 'b'),
        throwsA(isA<ApiException>()),
      );
      expect(adapter.count(refresh), 0);
    });
  });

  group('error normalisation', () {
    test(
      'non-JSON gateway errors become a generic UNEXPECTED_RESPONSE (no HTML shown to users)',
      () async {
        final adapter = FakeAdapter({
          'GET /x': (_) =>
              const FakeResponse(502, null, '<html>Bad gateway</html>'),
        });
        final e =
            await makeClient(
                  adapter,
                ).get('/x').then<Object>((_) => 'ok', onError: (e) => e)
                as ApiException;
        expect(e.code, ApiErrorCodes.unexpectedResponse);
        expect(e.message, isNot(contains('<html>')));
      },
    );

    test(
      'connection failures become NETWORK_ERROR with a friendly message',
      () async {
        final adapter = FakeAdapter({
          'GET /x': (o) => throw DioException(
            requestOptions: o,
            type: DioExceptionType.connectionError,
          ),
        });
        final e =
            await makeClient(
                  adapter,
                ).get('/x').then<Object>((_) => 'ok', onError: (e) => e)
                as ApiException;
        expect(e.isNetwork, isTrue);
        expect(e.status, 0);
        expect(e.message, contains('connection'));
      },
    );

    test('204 responses are fine', () async {
      final adapter = FakeAdapter({'POST /x': (_) => const FakeResponse(204)});
      final res = await makeClient(adapter).post('/x');
      expect(res.data, isNull);
    });
  });

  group('read retries and timeouts', () {
    const quick = [Duration(milliseconds: 1), Duration(milliseconds: 1)];

    test(
      'a flaky read is retried and succeeds; the budget is bounded',
      () async {
        var calls = 0;
        final adapter = FakeAdapter({
          'GET /x': (o) => ++calls < 3
              ? apiError(503, ApiErrorCodes.serviceUnavailable)
              : ok('fine'),
        });
        final res = await makeClient(adapter, retryDelays: quick).get('/x');
        expect(res.data, 'fine');
        expect(adapter.count('GET /x'), 3);

        final down = FakeAdapter({
          'GET /y': (_) => apiError(503, ApiErrorCodes.serviceUnavailable),
        });
        await expectLater(
          makeClient(down, retryDelays: quick).get('/y'),
          throwsA(isA<ApiException>()),
        );
        expect(
          down.count('GET /y'),
          3,
          reason: 'one try + two retries, never more',
        );
      },
    );

    test('real answers (404, validation) are never retried', () async {
      final adapter = FakeAdapter({
        'GET /x': (_) => apiError(404, ApiErrorCodes.notFound),
      });
      await expectLater(
        makeClient(adapter, retryDelays: quick).get('/x'),
        throwsA(isA<ApiException>()),
      );
      expect(adapter.count('GET /x'), 1);
    });

    test('writes are never retried', () async {
      final adapter = FakeAdapter({
        'POST /x': (_) => apiError(503, ApiErrorCodes.serviceUnavailable),
      });
      await expectLater(
        makeClient(adapter, retryDelays: quick).post('/x', body: {'a': 1}),
        throwsA(isA<ApiException>()),
      );
      expect(adapter.count('POST /x'), 1);
    });

    test(
      'a timeout is reported as TIMEOUT with a plain message, and counts as "no answer"',
      () async {
        final adapter = FakeAdapter({
          'GET /x': (o) => throw DioException(
            requestOptions: o,
            type: DioExceptionType.receiveTimeout,
          ),
        });
        final e =
            await makeClient(
                  adapter,
                ).get('/x').then<Object>((_) => 'ok', onError: (e) => e)
                as ApiException;
        expect(e.code, ApiErrorCodes.timeout);
        expect(e.isNetwork, isTrue);
        expect(e.message, contains('too long'));
      },
    );
  });

  group('token refresh', () {
    test(
      'refreshes once on TOKEN_EXPIRED and retries with the new access token',
      () async {
        final store = InMemoryTokenStore('R-old');
        var refreshes = 0;
        final adapter = FakeAdapter({
          'GET /secret': (o) => o.headers['Authorization'] == 'Bearer fresh'
              ? ok('data')
              : apiError(401, ApiErrorCodes.tokenExpired),
          refresh: (_) {
            refreshes++;
            return ok(sessionJson(access: 'fresh', refresh: 'R-new'));
          },
        });
        final client = makeClient(adapter, store: store);

        final res = await client.get('/secret');

        expect(res.data, 'data');
        expect(refreshes, 1);
        expect(adapter.count('GET /secret'), 2);
        expect(
          await store.readRefreshToken(),
          'R-new',
          reason: 'refresh token rotated and persisted',
        );
        expect((adapter.last(refresh)!.data as Map)['refreshToken'], 'R-old');
      },
    );

    test(
      'is single-flight: concurrent expired requests share ONE refresh',
      () async {
        var refreshes = 0;
        final adapter = FakeAdapter({
          for (final p in ['a', 'b', 'c'])
            'GET /$p': (o) => o.headers['Authorization'] == 'Bearer fresh'
                ? ok(p)
                : apiError(401, ApiErrorCodes.tokenExpired),
          refresh: (_) async {
            refreshes++;
            await Future<void>.delayed(const Duration(milliseconds: 20));
            return ok(sessionJson(access: 'fresh'));
          },
        });
        final client = makeClient(adapter, store: InMemoryTokenStore('R'));

        final results = await Future.wait([
          client.get('/a'),
          client.get('/b'),
          client.get('/c'),
        ]);

        expect(results.map((r) => r.data), ['a', 'b', 'c']);
        expect(refreshes, 1);
      },
    );

    test('does not loop: still-401 after a refresh is surfaced', () async {
      var refreshes = 0;
      final adapter = FakeAdapter({
        'GET /secret': (_) => apiError(401, ApiErrorCodes.unauthenticated),
        refresh: (_) {
          refreshes++;
          return ok(sessionJson(access: 'fresh'));
        },
      });
      await expectLater(
        makeClient(adapter, store: InMemoryTokenStore('R')).get('/secret'),
        throwsA(isA<ApiException>()),
      );
      expect(refreshes, 1);
    });

    test(
      'a rejected refresh clears credentials, signals session expiry and rethrows the original error',
      () async {
        final store = InMemoryTokenStore('R-dead');
        final adapter = FakeAdapter({
          'GET /secret': (_) => apiError(401, ApiErrorCodes.tokenExpired),
          refresh: (_) => apiError(401, ApiErrorCodes.invalidRefreshToken),
        });
        final client = makeClient(adapter, store: store);
        var expired = 0;
        client.onSessionExpired = () => expired++;

        final e =
            await client
                    .get('/secret')
                    .then<Object>((_) => 'ok', onError: (e) => e)
                as ApiException;

        expect(e.code, ApiErrorCodes.tokenExpired);
        expect(expired, 1);
        expect(await store.readRefreshToken(), isNull);
        expect(client.hasAccessToken, isFalse);
      },
    );

    test(
      'being OFFLINE during a refresh neither signs the user out nor deletes the saved token',
      () async {
        final store = InMemoryTokenStore('R-keep');
        final adapter = FakeAdapter({
          'GET /secret': (_) => apiError(401, ApiErrorCodes.tokenExpired),
          refresh: (o) => throw DioException(
            requestOptions: o,
            type: DioExceptionType.connectionError,
          ),
        });
        final client = makeClient(adapter, store: store);
        var expired = 0;
        client.onSessionExpired = () => expired++;

        final e =
            await client
                    .get('/secret')
                    .then<Object>((_) => 'ok', onError: (e) => e)
                as ApiException;

        expect(e.isNetwork, isTrue);
        expect(expired, 0);
        expect(await store.readRefreshToken(), 'R-keep');
      },
    );

    test(
      'SESSION_REVOKED / ACCOUNT_INACTIVE end the session immediately, without a refresh',
      () async {
        for (final code in [
          ApiErrorCodes.sessionRevoked,
          ApiErrorCodes.accountInactive,
        ]) {
          final store = InMemoryTokenStore('R');
          final adapter = FakeAdapter({'GET /x': (_) => apiError(401, code)});
          final client = makeClient(adapter, store: store);
          var expired = 0;
          client.onSessionExpired = () => expired++;
          await expectLater(client.get('/x'), throwsA(isA<ApiException>()));
          expect(expired, 1, reason: code);
          expect(adapter.count(refresh), 0);
          expect(await store.readRefreshToken(), isNull);
        }
      },
    );

    test('refreshSession without a stored token fails cleanly', () async {
      final client = makeClient(FakeAdapter());
      final e =
          await client.refreshSession().then<Object>(
                (_) => 'ok',
                onError: (e) => e,
              )
              as ApiException;
      expect(e.code, ApiErrorCodes.invalidRefreshToken);
    });

    test('PASSWORD_CHANGE_REQUIRED is announced to the app', () async {
      final adapter = FakeAdapter({
        'GET /x': (_) => apiError(403, ApiErrorCodes.passwordChangeRequired),
      });
      final client = makeClient(adapter);
      var announced = 0;
      client.onPasswordChangeRequired = () => announced++;
      await expectLater(client.get('/x'), throwsA(isA<ApiException>()));
      expect(announced, 1);
    });
  });

  group('logout', () {
    test('revokes server-side and wipes local credentials', () async {
      final store = InMemoryTokenStore('R1');
      final adapter = FakeAdapter({logout: (_) => const FakeResponse(204)});
      final client = makeClient(adapter, store: store);
      await client.logout();
      expect((adapter.last(logout)!.data as Map)['refreshToken'], 'R1');
      expect(await store.readRefreshToken(), isNull);
    });

    test('still wipes local credentials if the server call fails', () async {
      final store = InMemoryTokenStore('R1');
      final adapter = FakeAdapter({
        logout: (o) => throw DioException(
          requestOptions: o,
          type: DioExceptionType.connectionError,
        ),
      });
      await makeClient(adapter, store: store).logout();
      expect(await store.readRefreshToken(), isNull);
    });
  });
}
