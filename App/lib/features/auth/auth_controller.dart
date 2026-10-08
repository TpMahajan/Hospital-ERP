import 'package:flutter/foundation.dart';

import '../../core/network/api_client.dart';
import '../../core/network/api_error_codes.dart';
import '../../core/network/api_exception.dart';
import '../../core/network/models.dart';

enum AuthStatus { unknown, authenticated, unauthenticated }

/// Session state for the app. The server is authoritative: [can] only decides what to SHOW.
class AuthController extends ChangeNotifier {
  AuthController(this._api) {
    _api.onSessionExpired = () =>
        _reset(notice: 'Your session has ended. Please sign in again.');
    _api.onPasswordChangeRequired = () {
      if (_status == AuthStatus.authenticated && !_mustChangePassword) {
        _mustChangePassword = true;
        notifyListeners();
      }
    };
  }

  final ApiClient _api;

  AuthStatus _status = AuthStatus.unknown;
  UserProfile? _user;
  List<String> _permissions = const [];
  List<RoleGrant> _grants = const [];
  bool _mustChangePassword = false;
  String? _notice;

  AuthStatus get status => _status;
  UserProfile? get user => _user;
  List<String> get permissions => _permissions;
  List<RoleGrant> get grants => _grants;
  bool get mustChangePassword => _mustChangePassword;
  String? get notice => _notice;
  bool can(String permission) => _permissions.contains(permission);

  /// App start: try to resume from the stored refresh token.
  Future<void> restore() async {
    try {
      _apply(await _api.refreshSession());
    } on ApiException catch (e) {
      // Offline at launch: keep the stored token and show the login screen with an explanation,
      // rather than destroying a valid session.
      _reset(
        notice: e.isNetwork
            ? 'You appear to be offline. Connect and sign in again.'
            : null,
      );
    }
  }

  /// Throws [ApiException] for the UI to present.
  Future<void> login(String email, String password) async {
    _apply(await _api.login(email, password));
  }

  Future<void> logout() async {
    await _api.logout();
    _reset();
  }

  Future<void> changePassword(
    String currentPassword,
    String newPassword,
  ) async {
    await _api.post(
      '/api/v1/auth/change-password',
      body: {'currentPassword': currentPassword, 'newPassword': newPassword},
    );
    final me = await _api.get('/api/v1/auth/me');
    _mustChangePassword = (me.asMap['mustChangePassword'] as bool?) ?? false;
    notifyListeners();
  }

  void _apply(AuthSession s) {
    _user = s.user;
    _permissions = s.permissions;
    _grants = s.grants;
    _mustChangePassword = s.mustChangePassword;
    _notice = null;
    _status = AuthStatus.authenticated;
    notifyListeners();
  }

  void _reset({String? notice}) {
    _user = null;
    _permissions = const [];
    _grants = const [];
    _mustChangePassword = false;
    _notice = notice;
    _status = AuthStatus.unauthenticated;
    notifyListeners();
  }

  /// Friendly text for login failures (codes, never server prose, decide the wording).
  static String loginMessage(ApiException e) => switch (e.code) {
    ApiErrorCodes.invalidCredentials => 'The email or password is incorrect.',
    ApiErrorCodes.accountLocked =>
      'This account is temporarily locked after too many failed attempts. Try again later.',
    ApiErrorCodes.accountInactive =>
      'This account is not active. Contact the hospital.',
    ApiErrorCodes.rateLimited =>
      'Too many attempts. Please wait a minute and try again.',
    ApiErrorCodes.networkError => e.message,
    _ => e.message,
  };
}
