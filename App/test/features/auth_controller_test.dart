import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hospital_erp_mobile/core/network/api_error_codes.dart';
import 'package:hospital_erp_mobile/core/network/api_exception.dart';
import 'package:hospital_erp_mobile/core/storage/token_store.dart';
import 'package:hospital_erp_mobile/features/auth/auth_controller.dart';
import 'package:hospital_erp_mobile/router/app_router.dart';

import '../helpers/fake_api.dart';

const login = 'POST /api/v1/auth/login';
const refresh = 'POST /api/v1/auth/refresh';
const logout = 'POST /api/v1/auth/logout';

void main() {
  group('restore (app start)', () {
    test('no saved session → unauthenticated, no network call', () async {
      final adapter = FakeAdapter();
      final auth = AuthController(makeClient(adapter));
      expect(auth.status, AuthStatus.unknown);
      await auth.restore();
      expect(auth.status, AuthStatus.unauthenticated);
      expect(adapter.calls, isEmpty);
    });

    test(
      'valid saved session → authenticated with profile and permissions',
      () async {
        final adapter = FakeAdapter({
          refresh: (_) => ok(
            sessionJson(permissions: ['patient.read', 'appointment.create']),
          ),
        });
        final auth = AuthController(
          makeClient(adapter, store: InMemoryTokenStore('R')),
        );
        await auth.restore();
        expect(auth.status, AuthStatus.authenticated);
        expect(auth.user!.displayName, 'Ana Rao');
        expect(auth.can('appointment.create'), isTrue);
        expect(auth.can('billing.refund.approve'), isFalse);
      },
    );

    test(
      'revoked/expired saved session → unauthenticated and the dead token is deleted',
      () async {
        final store = InMemoryTokenStore('R-dead');
        final adapter = FakeAdapter({
          refresh: (_) => apiError(401, ApiErrorCodes.invalidRefreshToken),
        });
        final auth = AuthController(makeClient(adapter, store: store));
        await auth.restore();
        expect(auth.status, AuthStatus.unauthenticated);
        expect(await store.readRefreshToken(), isNull);
      },
    );

    test(
      'offline at launch → login screen with an explanation, saved token kept',
      () async {
        final store = InMemoryTokenStore('R-keep');
        final adapter = FakeAdapter({
          refresh: (o) => throw DioException(
            requestOptions: o,
            type: DioExceptionType.connectionError,
          ),
        });
        final auth = AuthController(makeClient(adapter, store: store));
        await auth.restore();
        expect(auth.status, AuthStatus.unauthenticated);
        expect(auth.notice, contains('offline'));
        expect(await store.readRefreshToken(), 'R-keep');
      },
    );
  });

  group('secure storage failures never wedge the app', () {
    test(
      'an unreadable token store on launch → login screen, not an endless splash',
      () async {
        final auth = AuthController(
          makeClient(FakeAdapter(), store: _BrokenStore()),
        );
        await auth.restore();
        expect(auth.status, AuthStatus.unauthenticated);
      },
    );

    test('an unwritable token store: login still works for this run', () async {
      final adapter = FakeAdapter({login: (_) => ok(sessionJson())});
      final auth = AuthController(makeClient(adapter, store: _BrokenStore()));
      await auth.login('a', 'b');
      expect(auth.status, AuthStatus.authenticated);
    });

    test('logout completes even if the store cannot be cleared', () async {
      final adapter = FakeAdapter({login: (_) => ok(sessionJson())});
      final auth = AuthController(makeClient(adapter, store: _BrokenStore()));
      await auth.login('a', 'b');
      await auth.logout();
      expect(auth.status, AuthStatus.unauthenticated);
    });
  });

  group('login / logout', () {
    test(
      'login success authenticates and persists only the refresh token',
      () async {
        final store = InMemoryTokenStore();
        final auth = AuthController(
          makeClient(
            FakeAdapter({login: (_) => ok(sessionJson(refresh: 'R9'))}),
            store: store,
          ),
        );
        await auth.login('ana@hospital.example', 'pw');
        expect(auth.status, AuthStatus.authenticated);
        expect(await store.readRefreshToken(), 'R9');
      },
    );

    test(
      'login failure throws ApiException and leaves the user unauthenticated',
      () async {
        final auth = AuthController(
          makeClient(
            FakeAdapter({
              login: (_) => apiError(401, ApiErrorCodes.invalidCredentials),
            }),
          ),
        );
        await expectLater(auth.login('a', 'b'), throwsA(isA<ApiException>()));
        expect(auth.status, isNot(AuthStatus.authenticated));
      },
    );

    test('logout revokes, clears state and the stored token', () async {
      final store = InMemoryTokenStore();
      final adapter = FakeAdapter({
        login: (_) => ok(sessionJson()),
        logout: (_) => const FakeResponse(204),
      });
      final auth = AuthController(makeClient(adapter, store: store));
      await auth.login('a', 'b');
      await auth.logout();
      expect(auth.status, AuthStatus.unauthenticated);
      expect(auth.user, isNull);
      expect(auth.permissions, isEmpty);
      expect(await store.readRefreshToken(), isNull);
      expect(adapter.count(logout), 1);
    });

    test(
      'a session that dies mid-use returns the user to login with a notice',
      () async {
        final adapter = FakeAdapter({
          login: (_) => ok(sessionJson()),
          'GET /api/v1/x': (_) => apiError(401, ApiErrorCodes.sessionRevoked),
        });
        final client = makeClient(adapter);
        final auth = AuthController(client);
        await auth.login('a', 'b');
        await expectLater(
          client.get('/api/v1/x'),
          throwsA(isA<ApiException>()),
        );
        expect(auth.status, AuthStatus.unauthenticated);
        expect(auth.notice, contains('session has ended'));
      },
    );

    test('login messages are driven by error codes', () {
      String msg(String code) => AuthController.loginMessage(
        ApiException(status: 401, code: code, message: 'server prose'),
      );
      expect(msg(ApiErrorCodes.invalidCredentials), contains('incorrect'));
      expect(msg(ApiErrorCodes.accountLocked), contains('locked'));
      expect(msg(ApiErrorCodes.accountInactive), contains('not active'));
      expect(msg(ApiErrorCodes.rateLimited), contains('Too many'));
      expect(msg('SOMETHING_ELSE'), 'server prose');
    });
  });

  group('forced password change', () {
    test(
      'mustChangePassword is surfaced and cleared after a successful change',
      () async {
        final adapter = FakeAdapter({
          login: (_) => ok(sessionJson(mustChange: true)),
          'POST /api/v1/auth/change-password': (_) => const FakeResponse(204),
          'GET /api/v1/auth/me': (_) => ok({'mustChangePassword': false}),
        });
        final auth = AuthController(makeClient(adapter));
        await auth.login('a', 'b');
        expect(auth.mustChangePassword, isTrue);
        await auth.changePassword('old', 'a-brand-new-passphrase');
        expect(auth.mustChangePassword, isFalse);
        expect(
          (adapter.last('POST /api/v1/auth/change-password')!.data
              as Map)['newPassword'],
          'a-brand-new-passphrase',
        );
      },
    );

    test(
      'a server-side PASSWORD_CHANGE_REQUIRED flips an in-progress session',
      () async {
        final adapter = FakeAdapter({
          login: (_) => ok(sessionJson()),
          'GET /api/v1/x': (_) =>
              apiError(403, ApiErrorCodes.passwordChangeRequired),
        });
        final client = makeClient(adapter);
        final auth = AuthController(client);
        await auth.login('a', 'b');
        await expectLater(
          client.get('/api/v1/x'),
          throwsA(isA<ApiException>()),
        );
        expect(auth.mustChangePassword, isTrue);
      },
    );
  });

  group('router redirects (authRedirect)', () {
    Future<AuthController> state(
      AuthStatus target, {
      bool mustChange = false,
    }) async {
      final adapter = FakeAdapter({
        login: (_) => ok(sessionJson(mustChange: mustChange)),
        refresh: (_) => apiError(401, ApiErrorCodes.invalidRefreshToken),
      });
      final auth = AuthController(
        makeClient(adapter, store: InMemoryTokenStore('R')),
      );
      if (target == AuthStatus.authenticated) await auth.login('a', 'b');
      if (target == AuthStatus.unauthenticated) await auth.restore();
      return auth;
    }

    test('unknown → splash from anywhere', () async {
      final a = await state(AuthStatus.unknown);
      expect(authRedirect(a, '/'), Routes.splash);
      expect(authRedirect(a, Routes.splash), isNull);
    });

    test('unauthenticated → login from every protected route', () async {
      final a = await state(AuthStatus.unauthenticated);
      for (final p in [Routes.home, Routes.splash, Routes.changePassword]) {
        expect(authRedirect(a, p), Routes.login, reason: p);
      }
      expect(authRedirect(a, Routes.login), isNull);
    });

    test('authenticated → home from splash/login, free elsewhere', () async {
      final a = await state(AuthStatus.authenticated);
      expect(authRedirect(a, Routes.splash), Routes.home);
      expect(authRedirect(a, Routes.login), Routes.home);
      expect(authRedirect(a, Routes.home), isNull);
    });

    test(
      'a pending password change traps the user on the change-password screen',
      () async {
        final a = await state(AuthStatus.authenticated, mustChange: true);
        expect(authRedirect(a, Routes.home), Routes.changePassword);
        expect(authRedirect(a, Routes.login), Routes.changePassword);
        expect(authRedirect(a, Routes.changePassword), isNull);
      },
    );
  });
}

/// Simulates Keychain/Keystore failures (e.g. missing entitlement, corrupted store).
class _BrokenStore implements TokenStore {
  @override
  Future<String?> readRefreshToken() async =>
      throw StateError('keychain unavailable');
  @override
  Future<void> saveRefreshToken(String token) async =>
      throw StateError('keychain unavailable');
  @override
  Future<void> clear() async => throw StateError('keychain unavailable');
}
