import 'package:flutter/widgets.dart';
import 'package:go_router/go_router.dart';

import '../features/appointments/appointment_detail_screen.dart';
import '../features/appointments/appointments_screen.dart';
import '../features/auth/auth_controller.dart';
import '../features/auth/change_password_screen.dart';
import '../features/auth/login_screen.dart';
import '../features/home/home_screen.dart';
import '../features/patient/patient_profile_screen.dart';
import '../features/splash/splash_screen.dart';

abstract final class Routes {
  static const splash = '/splash';
  static const login = '/login';
  static const changePassword = '/change-password';
  static const home = '/';
  static const profile = '/profile';
  static const appointments = '/appointments';
}

/// Pure redirect rule (unit-tested): where must the user be, given the auth state?
String? authRedirect(AuthController auth, String location) {
  switch (auth.status) {
    case AuthStatus.unknown:
      return location == Routes.splash ? null : Routes.splash;
    case AuthStatus.unauthenticated:
      return location == Routes.login ? null : Routes.login;
    case AuthStatus.authenticated:
      if (auth.mustChangePassword) {
        return location == Routes.changePassword ? null : Routes.changePassword;
      }
      if (location == Routes.splash || location == Routes.login) {
        return Routes.home;
      }
      return null;
  }
}

GoRouter buildRouter(AuthController auth) => GoRouter(
  initialLocation: Routes.splash,
  refreshListenable: auth,
  redirect: (BuildContext context, GoRouterState state) =>
      authRedirect(auth, state.matchedLocation),
  routes: [
    GoRoute(path: Routes.splash, builder: (_, _) => const SplashScreen()),
    GoRoute(path: Routes.login, builder: (_, _) => const LoginScreen()),
    GoRoute(
      path: Routes.changePassword,
      builder: (_, _) => const ChangePasswordScreen(),
    ),
    GoRoute(path: Routes.home, builder: (_, _) => const HomeScreen()),
    GoRoute(
      path: Routes.profile,
      builder: (_, _) => const PatientProfileScreen(),
    ),
    GoRoute(
      path: Routes.appointments,
      builder: (_, _) => const AppointmentsScreen(),
      routes: [
        GoRoute(
          path: ':id',
          builder: (_, state) => AppointmentDetailScreen(
            appointmentId: state.pathParameters['id']!,
          ),
        ),
      ],
    ),
  ],
);
