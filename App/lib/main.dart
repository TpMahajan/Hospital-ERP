import 'dart:io' show Platform;

import 'package:flutter/material.dart';

import 'app.dart';
import 'core/config/app_config.dart';
import 'core/network/api_client.dart';
import 'core/notifications/notification_service.dart';
import 'core/storage/token_store.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final config = AppConfig.fromEnvironment()..validate();

  runApp(
    HospitalApp(
      apiClient: ApiClient(
        config: config,
        tokenStore: SecureTokenStore(),
        platform: Platform.operatingSystem,
        deviceName: 'Hospital ERP mobile (${Platform.operatingSystem})',
      ),
      notifications: NoopNotificationService(),
    ),
  );
}
