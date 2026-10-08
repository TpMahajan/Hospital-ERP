import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hospital_erp_mobile/app.dart';
import 'package:hospital_erp_mobile/core/network/api_error_codes.dart';
import 'package:hospital_erp_mobile/core/notifications/notification_service.dart';
import 'package:hospital_erp_mobile/core/storage/token_store.dart';

import '../helpers/fake_api.dart';

const login = 'POST /api/v1/auth/login';
const refresh = 'POST /api/v1/auth/refresh';
const logout = 'POST /api/v1/auth/logout';
const info = 'GET /api/v1';

Map<String, Handler> baseRoutes([Map<String, Handler>? extra]) => {
  refresh: (_) => apiError(401, ApiErrorCodes.invalidRefreshToken),
  info: (_) => ok({'name': 'api', 'version': '9.9.9', 'apiVersion': 'v1'}),
  ...?extra,
};

Future<FakeAdapter> pumpApp(
  WidgetTester tester,
  Map<String, Handler> routes, {
  TokenStore? store,
}) async {
  final adapter = FakeAdapter(routes);
  await tester.pumpWidget(
    HospitalApp(
      apiClient: makeClient(adapter, store: store),
      notifications: NoopNotificationService(),
    ),
  );
  await tester.pumpAndSettle();
  return adapter;
}

Future<void> signIn(
  WidgetTester tester, {
  String email = 'ana@hospital.example',
  String password = 'a-long-password-1',
}) async {
  await tester.enterText(find.widgetWithText(TextField, 'Email'), email);
  await tester.enterText(find.widgetWithText(TextField, 'Password'), password);
  await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'app boots: shows the splash while restoring, then the login screen when anonymous',
    (tester) async {
      final adapter = FakeAdapter(baseRoutes());
      await tester.pumpWidget(
        HospitalApp(
          apiClient: makeClient(adapter),
          notifications: NoopNotificationService(),
        ),
      );
      expect(find.text('Restoring your session…'), findsOneWidget);
      await tester.pumpAndSettle();
      expect(find.text('Sign in'), findsWidgets);
      expect(find.widgetWithText(TextField, 'Email'), findsOneWidget);
    },
  );

  testWidgets('a saved session skips login and lands on home', (tester) async {
    final adapter = await pumpApp(
      tester,
      baseRoutes({refresh: (_) => ok(sessionJson())}),
      store: InMemoryTokenStore('R'),
    );
    expect(find.text('Welcome, Ana'), findsOneWidget);
    expect(find.text('Connected · API 9.9.9'), findsOneWidget);
    expect(adapter.count(login), 0);
  });

  testWidgets('login validates fields locally before calling the API', (
    tester,
  ) async {
    final adapter = await pumpApp(tester, baseRoutes());
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pump();
    expect(find.text('Enter your email address'), findsOneWidget);
    expect(find.text('Enter your password'), findsOneWidget);
    expect(adapter.count(login), 0);
  });

  testWidgets(
    'wrong credentials show a friendly message and keep the user on the login screen',
    (tester) async {
      await pumpApp(
        tester,
        baseRoutes({
          login: (_) => apiError(401, ApiErrorCodes.invalidCredentials),
        }),
      );
      await signIn(tester);
      expect(find.text('The email or password is incorrect.'), findsOneWidget);
      expect(find.widgetWithText(TextField, 'Email'), findsOneWidget);
    },
  );

  testWidgets('offline login shows the network message', (tester) async {
    await pumpApp(
      tester,
      baseRoutes({
        login: (o) => throw DioException(
          requestOptions: o,
          type: DioExceptionType.connectionError,
        ),
      }),
    );
    await signIn(tester);
    expect(find.textContaining('Cannot reach the server'), findsOneWidget);
  });

  testWidgets(
    'successful login navigates to home and stores the refresh token securely',
    (tester) async {
      final store = InMemoryTokenStore();
      await pumpApp(
        tester,
        baseRoutes({login: (_) => ok(sessionJson(refresh: 'R-secret'))}),
        store: store,
      );
      await signIn(tester);
      expect(find.text('Welcome, Ana'), findsOneWidget);
      expect(await store.readRefreshToken(), 'R-secret');
    },
  );

  testWidgets('the password field is obscured and can be toggled', (
    tester,
  ) async {
    await pumpApp(tester, baseRoutes());
    TextField password() =>
        tester.widget<TextField>(find.widgetWithText(TextField, 'Password'));
    expect(password().obscureText, isTrue);
    expect(password().enableSuggestions, isFalse);
    await tester.tap(find.byTooltip('Show password'));
    await tester.pump();
    expect(password().obscureText, isFalse);
  });

  testWidgets('sign out returns to login and wipes the stored token', (
    tester,
  ) async {
    final store = InMemoryTokenStore();
    await pumpApp(
      tester,
      baseRoutes({
        login: (_) => ok(sessionJson()),
        logout: (_) => const FakeResponse(204),
      }),
      store: store,
    );
    await signIn(tester);
    await tester.tap(find.byTooltip('Sign out'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(TextField, 'Email'), findsOneWidget);
    expect(await store.readRefreshToken(), isNull);
  });

  testWidgets(
    'an account that must change its password is held on that screen',
    (tester) async {
      await pumpApp(
        tester,
        baseRoutes({login: (_) => ok(sessionJson(mustChange: true))}),
      );
      await signIn(tester);
      expect(
        find.text('You must set a new password before you can continue.'),
        findsOneWidget,
      );
      expect(find.text('Welcome, Ana'), findsNothing);
    },
  );

  testWidgets(
    'change-password validates locally and maps server field errors',
    (tester) async {
      await pumpApp(
        tester,
        baseRoutes({
          login: (_) => ok(sessionJson(mustChange: true)),
          'POST /api/v1/auth/change-password': (_) =>
              apiError(422, ApiErrorCodes.validationError, 'Invalid', [
                {
                  'path': 'currentPassword',
                  'message': 'Current password is incorrect',
                },
              ]),
        }),
      );
      await signIn(tester);

      await tester.enterText(
        find.widgetWithText(TextField, 'Current password'),
        'x',
      );
      await tester.enterText(
        find.widgetWithText(TextField, 'New password'),
        'short',
      );
      await tester.enterText(
        find.widgetWithText(TextField, 'Confirm new password'),
        'other',
      );
      await tester.tap(find.widgetWithText(FilledButton, 'Change password'));
      await tester.pump();
      expect(find.text('Use at least 12 characters'), findsOneWidget);
      expect(find.text('Passwords do not match'), findsOneWidget);

      await tester.enterText(
        find.widgetWithText(TextField, 'New password'),
        'a-long-enough-pass',
      );
      await tester.enterText(
        find.widgetWithText(TextField, 'Confirm new password'),
        'a-long-enough-pass',
      );
      await tester.tap(find.widgetWithText(FilledButton, 'Change password'));
      await tester.pumpAndSettle();
      expect(find.text('Current password is incorrect'), findsOneWidget);
    },
  );

  testWidgets(
    'home shows an error state with retry when the API is unreachable',
    (tester) async {
      // the home screen now carries the patient's next-appointment card, so give the test a tall viewport
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      var up = false;
      await pumpApp(
        tester,
        baseRoutes({
          refresh: (_) => ok(sessionJson()),
          info: (o) {
            if (!up) {
              throw DioException(
                requestOptions: o,
                type: DioExceptionType.connectionError,
              );
            }
            return ok({'version': '1.2.3'});
          },
        }),
        store: InMemoryTokenStore('R'),
      );
      expect(find.text('Cannot reach the server'), findsOneWidget);
      up = true;
      await tester.tap(find.widgetWithText(OutlinedButton, 'Try again'));
      await tester.pumpAndSettle();
      expect(find.text('Connected · API 1.2.3'), findsOneWidget);
    },
  );

  testWidgets(
    'home lists the roles and permission count without inventing data',
    (tester) async {
      await pumpApp(
        tester,
        baseRoutes({
          refresh: (_) => ok(
            sessionJson(permissions: ['self.record.read', 'self.billing.read']),
          ),
        }),
        store: InMemoryTokenStore('R'),
      );
      expect(find.textContaining('patient'), findsWidgets);
      expect(find.text('2 permissions granted'), findsOneWidget);
    },
  );
}
