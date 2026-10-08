import 'package:flutter_test/flutter_test.dart';
import 'package:hospital_erp_mobile/core/config/app_config.dart';
import 'package:hospital_erp_mobile/core/notifications/notification_service.dart';
import 'package:hospital_erp_mobile/core/storage/token_store.dart';

void main() {
  group('AppConfig.validate', () {
    test('accepts cleartext localhost only for development', () {
      expect(
        () => const AppConfig(
          apiBaseUrl: 'http://localhost:4000',
          environment: 'development',
        ).validate(),
        returnsNormally,
      );
    });

    test('staging and production must use https', () {
      for (final env in ['staging', 'production']) {
        expect(
          () => AppConfig(
            apiBaseUrl: 'http://api.example.org',
            environment: env,
          ).validate(),
          throwsStateError,
          reason: env,
        );
        expect(
          () => AppConfig(
            apiBaseUrl: 'https://api.example.org',
            environment: env,
          ).validate(),
          returnsNormally,
          reason: env,
        );
      }
    });

    test('rejects malformed URLs', () {
      for (final bad in ['', 'not a url', 'localhost:4000', '/relative']) {
        expect(
          () =>
              AppConfig(apiBaseUrl: bad, environment: 'development').validate(),
          throwsStateError,
          reason: bad,
        );
      }
    });

    test('environment flags', () {
      expect(
        const AppConfig(
          apiBaseUrl: 'https://x.y',
          environment: 'production',
        ).isProduction,
        isTrue,
      );
      expect(
        const AppConfig(
          apiBaseUrl: 'https://x.y',
          environment: 'staging',
        ).isHardened,
        isTrue,
      );
      expect(
        const AppConfig(
          apiBaseUrl: 'http://x.y',
          environment: 'development',
        ).isHardened,
        isFalse,
      );
    });
  });

  group('InMemoryTokenStore', () {
    test('save / read / clear', () async {
      final s = InMemoryTokenStore();
      expect(await s.readRefreshToken(), isNull);
      await s.saveRefreshToken('abc');
      expect(await s.readRefreshToken(), 'abc');
      await s.clear();
      expect(await s.readRefreshToken(), isNull);
    });
  });

  group('NoopNotificationService (foundation)', () {
    test('reports push as unavailable instead of pretending to work', () async {
      final n = NoopNotificationService();
      await n.initialize();
      expect(n.isAvailable, isFalse);
      expect(await n.requestPermission(), isFalse);
      expect(await n.deviceToken(), isNull);
    });

    test(
      'foreground stream carries notifications (hook for the real provider)',
      () async {
        final n = NoopNotificationService();
        final future = n.foreground.first;
        n.debugEmit(const AppNotification(id: '1', title: 'Report ready'));
        expect((await future).title, 'Report ready');
      },
    );
  });
}
