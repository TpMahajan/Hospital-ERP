import 'dart:async';

class AppNotification {
  const AppNotification({required this.id, required this.title, this.body});
  final String id;
  final String title;
  final String? body;
}

/// Notification FOUNDATION. The app depends on this interface only; the push provider
/// (FCM on Android, APNs via FCM on iOS) is plugged in during Phase 12/15 without touching
/// screens. Until then [NoopNotificationService] keeps the app functional and honest: it reports
/// that push is unavailable rather than pretending to work.
abstract class NotificationService {
  /// Prepare the provider. Must be safe to call more than once.
  Future<void> initialize();

  /// Ask the OS for permission. Returns whether notifications may be shown.
  Future<bool> requestPermission();

  /// Device push token to register with the backend (null while unavailable).
  Future<String?> deviceToken();

  /// Notifications delivered while the app is in the foreground.
  Stream<AppNotification> get foreground;

  bool get isAvailable;
}

class NoopNotificationService implements NotificationService {
  final _controller = StreamController<AppNotification>.broadcast();

  @override
  Future<void> initialize() async {}

  @override
  Future<bool> requestPermission() async => false;

  @override
  Future<String?> deviceToken() async => null;

  @override
  Stream<AppNotification> get foreground => _controller.stream;

  @override
  bool get isAvailable => false;

  /// Test hook: simulate a delivered notification.
  void debugEmit(AppNotification n) => _controller.add(n);
}
