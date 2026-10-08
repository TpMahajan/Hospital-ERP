import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:hospital_erp_mobile/core/config/app_config.dart';
import 'package:hospital_erp_mobile/core/network/api_client.dart';
import 'package:hospital_erp_mobile/core/storage/token_store.dart';

typedef Handler = FutureOr<FakeResponse> Function(RequestOptions options);

class FakeResponse {
  const FakeResponse(this.status, [this.body, this.rawBody]);
  final int status;
  final Object? body;
  final String? rawBody;
}

FakeResponse ok(Object? data, {Map<String, dynamic>? meta}) => FakeResponse(
  200,
  {'success': true, 'data': data, 'meta': ?meta, 'requestId': 'req-test'},
);

FakeResponse apiError(
  int status,
  String code, [
  String message = 'msg',
  List<Map<String, String>> details = const [],
]) => FakeResponse(status, {
  'success': false,
  'error': {'code': code, 'message': message, 'details': details},
  'requestId': 'req-err',
});

/// Dio adapter that serves canned responses keyed by "METHOD /path".
class FakeAdapter implements HttpClientAdapter {
  FakeAdapter([Map<String, Handler>? routes]) : routes = routes ?? {};

  final Map<String, Handler> routes;
  final List<RequestOptions> calls = [];

  int count(String key) =>
      calls.where((c) => '${c.method} ${c.path}' == key).length;
  RequestOptions? last(String key) =>
      calls.where((c) => '${c.method} ${c.path}' == key).lastOrNull;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    calls.add(options);
    final handler = routes['${options.method} ${options.path}'];
    if (handler == null) {
      throw StateError(
        'FakeAdapter: no route for ${options.method} ${options.path}',
      );
    }
    final res = await handler(options);
    final text = res.rawBody ?? (res.body == null ? '' : jsonEncode(res.body));
    return ResponseBody.fromString(
      text,
      res.status,
      headers: {
        Headers.contentTypeHeader: [
          res.rawBody != null ? 'text/html' : Headers.jsonContentType,
        ],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// Session payload as the API returns it (mobile: includes refreshToken).
Map<String, dynamic> sessionJson({
  String access = 'access-1',
  String refresh = 'refresh-1',
  String first = 'Ana',
  List<String> permissions = const ['patient.read'],
  bool mustChange = false,
}) => {
  'accessToken': access,
  'refreshToken': refresh,
  'expiresIn': 900,
  'tokenType': 'Bearer',
  'mustChangePassword': mustChange,
  'user': {
    'id': 'u1',
    'email': 'ana@hospital.example',
    'name': {'first': first, 'last': 'Rao'},
    'userType': 'patient',
  },
  'permissions': permissions,
  'grants': [
    {
      'roleKey': 'patient',
      'roleId': 'r1',
      'scope': {
        'organizationId': 'o1',
        'facilityIds': <String>[],
        'departmentIds': <String>[],
      },
    },
  ],
};

/// Tests fail fast by default (no retry pauses); retry behaviour has its own tests.
ApiClient makeClient(
  FakeAdapter adapter, {
  TokenStore? store,
  List<Duration> retryDelays = const [],
}) {
  final dio = Dio(
    BaseOptions(
      baseUrl: 'http://api.test',
      validateStatus: (_) => true,
      headers: const {'Accept': 'application/json', 'X-Client-Type': 'mobile'},
    ),
  )..httpClientAdapter = adapter;
  return ApiClient(
    config: const AppConfig(
      apiBaseUrl: 'http://api.test',
      environment: 'development',
    ),
    tokenStore: store ?? InMemoryTokenStore(),
    dio: dio,
    platform: 'test',
    retryDelays: retryDelays,
  );
}
