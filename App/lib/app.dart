import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import 'core/network/api_client.dart';
import 'core/notifications/notification_service.dart';
import 'core/theme/app_theme.dart';
import 'features/appointments/appointment_repository.dart';
import 'features/auth/auth_controller.dart';
import 'features/patient/patient_repository.dart';
import 'router/app_router.dart';

/// Root widget. Dependencies are injected so tests can substitute the API client and services.
class HospitalApp extends StatefulWidget {
  const HospitalApp({
    super.key,
    required this.apiClient,
    required this.notifications,
    this.urlOpener = const SystemUrlOpener(),
  });

  final ApiClient apiClient;
  final NotificationService notifications;
  final UrlOpener urlOpener;

  @override
  State<HospitalApp> createState() => _HospitalAppState();
}

class _HospitalAppState extends State<HospitalApp> {
  late final AuthController _auth = AuthController(widget.apiClient);
  late final GoRouter _router = buildRouter(_auth);

  @override
  void initState() {
    super.initState();
    widget.notifications.initialize();
    _auth.restore();
  }

  @override
  void dispose() {
    _router.dispose();
    _auth.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MultiProvider(
      providers: [
        Provider<ApiClient>.value(value: widget.apiClient),
        Provider<NotificationService>.value(value: widget.notifications),
        Provider<UrlOpener>.value(value: widget.urlOpener),
        Provider<PatientRepository>(
          create: (_) => PatientRepository(widget.apiClient),
        ),
        Provider<AppointmentRepository>(
          create: (_) => AppointmentRepository(widget.apiClient),
        ),
        ChangeNotifierProvider<AuthController>.value(value: _auth),
      ],
      child: MaterialApp.router(
        title: 'Hospital ERP',
        debugShowCheckedModeBanner: false,
        theme: AppTheme.light(),
        darkTheme: AppTheme.dark(),
        themeMode: ThemeMode.system,
        routerConfig: _router,
      ),
    );
  }
}
