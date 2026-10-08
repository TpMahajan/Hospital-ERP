import 'package:dio/dio.dart';

import '../config/app_config.dart';
import '../storage/token_store.dart';
import 'api_error_codes.dart';
import 'api_exception.dart';
import 'models.dart';

class ApiResponse {
  const ApiResponse({this.data, this.meta, this.requestId});
  final Object? data;
  final Map<String, dynamic>? meta;
  final String? requestId;

  Map<String, dynamic> get asMap => (data as Map).cast<String, dynamic>();
  List<dynamic> get asList => data as List<dynamic>;
}

/// HTTP client for the Hospital ERP REST API.
///
/// - Sends `X-Client-Type: mobile`; the refresh token travels in the request/response BODY and is
///   persisted via [TokenStore] (no cookies on mobile).
/// - Access token is held in memory only.
/// - On 401 TOKEN_EXPIRED / UNAUTHENTICATED: refresh once (single-flight — concurrent callers share
///   one refresh) and retry; if refresh fails, [onSessionExpired] fires and the original error is
///   thrown. SESSION_REVOKED / ACCOUNT_INACTIVE end the session immediately.
/// - Every failure is normalised to [ApiException].
class ApiClient {
  ApiClient({
    required AppConfig config,
    required this.tokenStore,
    Dio? dio,
    this.deviceName = 'Mobile app',
    this.platform = 'unknown',
    this.appVersion = '0.1.0',
    this.retryDelays = const [
      Duration(milliseconds: 400),
      Duration(milliseconds: 1200),
    ],
  }) : _dio =
           dio ??
           Dio(
             BaseOptions(
               baseUrl: config.apiBaseUrl,
               connectTimeout: const Duration(seconds: 10),
               receiveTimeout: const Duration(seconds: 20),
               // Parse the error envelope ourselves instead of letting Dio throw on 4xx/5xx.
               validateStatus: (_) => true,
               headers: const {
                 'Accept': 'application/json',
                 'X-Client-Type': 'mobile',
               },
             ),
           );

  final Dio _dio;
  final TokenStore tokenStore;
  final String deviceName;
  final String platform;
  final String appVersion;

  /// Pauses before each retry of a failed READ; its length is the retry budget (never unbounded).
  final List<Duration> retryDelays;

  String? _accessToken;
  Future<AuthSession>? _refreshing;

  /// Set by AuthController: called when the session can no longer be recovered.
  void Function()? onSessionExpired;

  /// Called when the server requires a password change before anything else.
  void Function()? onPasswordChangeRequired;

  bool get hasAccessToken => _accessToken != null;

  // ------------------------------------------------------------------ token storage
  //
  // Secure storage can fail (Keychain without entitlements, a corrupted Keystore, a restore onto a
  // new device). That must never wedge the app: an unreadable token means "no saved session", and
  // an unwritable one means the session lives for this run only.

  Future<String?> _readStoredToken() async {
    try {
      return await tokenStore.readRefreshToken();
    } on Object {
      return null;
    }
  }

  Future<void> _saveStoredToken(String token) async {
    try {
      await tokenStore.saveRefreshToken(token);
    } on Object {
      // Session continues in memory; the user will sign in again on next launch.
    }
  }

  Future<void> _clearStoredToken() async {
    try {
      await tokenStore.clear();
    } on Object {
      // Nothing more can be done; the in-memory token is already dropped.
    }
  }

  // ------------------------------------------------------------------ session

  Future<AuthSession> login(String email, String password) async {
    final res = await send(
      'POST',
      '/api/v1/auth/login',
      body: {
        'email': email,
        'password': password,
        'device': {
          'name': deviceName,
          'platform': platform,
          'appVersion': appVersion,
        },
      },
      auth: false,
    );
    return _adoptSession(res.asMap);
  }

  /// Rotate the refresh token. Single-flight.
  Future<AuthSession> refreshSession() {
    return _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);
  }

  Future<AuthSession> _doRefresh() async {
    final stored = await _readStoredToken();
    if (stored == null) {
      _accessToken = null;
      throw const ApiException(
        status: 401,
        code: ApiErrorCodes.invalidRefreshToken,
        message: 'No saved session',
      );
    }
    try {
      final res = await send(
        'POST',
        '/api/v1/auth/refresh',
        body: {'refreshToken': stored},
        auth: false,
      );
      return _adoptSession(res.asMap);
    } on ApiException catch (e) {
      // A definitive rejection means the stored token is dead; a network blip is NOT a reason to
      // sign the user out, so keep the token in that case.
      if (e.status == 401 || e.status == 403) {
        _accessToken = null;
        await _clearStoredToken();
      }
      rethrow;
    }
  }

  Future<AuthSession> _adoptSession(Map<String, dynamic> json) async {
    final session = AuthSession.fromJson(json);
    _accessToken = session.accessToken;
    await _saveStoredToken(session.refreshToken);
    return session;
  }

  /// Best-effort server logout, then wipe local credentials regardless of the outcome.
  Future<void> logout() async {
    final stored = await _readStoredToken();
    try {
      if (stored != null) {
        await send(
          'POST',
          '/api/v1/auth/logout',
          body: {'refreshToken': stored},
          auth: false,
        );
      }
    } on ApiException {
      // Local sign-out matters more than the server round trip.
    } finally {
      await clearLocalSession();
    }
  }

  Future<void> clearLocalSession() async {
    _accessToken = null;
    await _clearStoredToken();
  }

  // ------------------------------------------------------------------ requests

  /// Reads retry transient failures a bounded number of times ([retryDelays]); writes are never retried here.
  Future<ApiResponse> get(String path, {Map<String, dynamic>? query}) async {
    for (var attempt = 0; ; attempt++) {
      try {
        return await send('GET', path, query: query);
      } on ApiException catch (e) {
        if (attempt >= retryDelays.length || !e.isTransient) rethrow;
        await Future<void>.delayed(retryDelays[attempt]);
      }
    }
  }

  Future<ApiResponse> post(String path, {Object? body}) =>
      send('POST', path, body: body);

  Future<ApiResponse> send(
    String method,
    String path, {
    Object? body,
    Map<String, dynamic>? query,
    bool auth = true,
    bool retried = false,
  }) async {
    try {
      return await _perform(method, path, body: body, query: query, auth: auth);
    } on ApiException catch (e) {
      if (auth && ApiErrorCodes.terminal.contains(e.code)) {
        await clearLocalSession();
        onSessionExpired?.call();
        rethrow;
      }
      if (e.code == ApiErrorCodes.passwordChangeRequired) {
        onPasswordChangeRequired?.call();
      }
      if (auth &&
          !retried &&
          e.status == 401 &&
          ApiErrorCodes.recoverable.contains(e.code)) {
        try {
          await refreshSession();
        } on ApiException catch (refreshError) {
          // Only a definitive rejection ends the session; offline just fails this request.
          if (!refreshError.isNetwork) onSessionExpired?.call();
          throw refreshError.isNetwork ? refreshError : e;
        }
        return send(
          method,
          path,
          body: body,
          query: query,
          auth: auth,
          retried: true,
        );
      }
      rethrow;
    }
  }

  Future<ApiResponse> _perform(
    String method,
    String path, {
    Object? body,
    Map<String, dynamic>? query,
    required bool auth,
  }) async {
    final Response<dynamic> res;
    try {
      res = await _dio.request<dynamic>(
        path,
        data: body,
        queryParameters: query,
        options: Options(
          method: method,
          headers: auth && _accessToken != null
              ? {'Authorization': 'Bearer $_accessToken'}
              : null,
          contentType: body == null ? null : Headers.jsonContentType,
        ),
      );
    } on DioException catch (e) {
      throw _fromDioError(e);
    }

    final status = res.statusCode ?? 0;
    final json = res.data is Map
        ? (res.data as Map).cast<String, dynamic>()
        : null;
    if (status == 204) return const ApiResponse();
    if (status >= 200 &&
        status < 300 &&
        json != null &&
        json['success'] != false) {
      return ApiResponse(
        data: json['data'],
        meta: (json['meta'] as Map?)?.cast<String, dynamic>(),
        requestId: json['requestId'] as String?,
      );
    }
    throw _fromEnvelope(status, json, res.headers.value('x-request-id'));
  }

  ApiException _fromEnvelope(
    int status,
    Map<String, dynamic>? json,
    String? headerRequestId,
  ) {
    final error = (json?['error'] as Map?)?.cast<String, dynamic>();
    if (error == null) {
      return ApiException(
        status: status,
        code: ApiErrorCodes.unexpectedResponse,
        message: 'The server returned an unexpected response.',
        requestId: headerRequestId,
      );
    }
    final details = ((error['details'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (d) => FieldIssue(
            path: '${d['path'] ?? ''}',
            message: '${d['message'] ?? ''}',
          ),
        )
        .toList();
    return ApiException(
      status: status,
      code: (error['code'] as String?) ?? ApiErrorCodes.unexpectedResponse,
      message: (error['message'] as String?) ?? 'Request failed',
      details: details,
      requestId: (json?['requestId'] as String?) ?? headerRequestId,
    );
  }

  ApiException _fromDioError(DioException e) {
    final timedOut =
        e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.sendTimeout ||
        e.type == DioExceptionType.receiveTimeout;
    return ApiException(
      status: 0,
      code: timedOut ? ApiErrorCodes.timeout : ApiErrorCodes.networkError,
      message: timedOut
          ? 'The server took too long to respond. Please try again.'
          : 'Cannot reach the server. Check your connection and try again.',
    );
  }
}
