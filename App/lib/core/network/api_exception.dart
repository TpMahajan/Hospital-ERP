import 'api_error_codes.dart';

class FieldIssue {
  const FieldIssue({required this.path, required this.message});
  final String path;
  final String message;
}

/// Every failure the UI can see. Built from the server's error envelope
/// `{ success:false, error:{code,message,details[]}, requestId }`, or synthesised for network
/// problems, so screens deal with exactly one error type.
class ApiException implements Exception {
  const ApiException({
    required this.status,
    required this.code,
    required this.message,
    this.details = const [],
    this.requestId,
  });

  final int status;
  final String code;
  final String message;
  final List<FieldIssue> details;
  final String? requestId;

  /// The request never got an answer (offline, unreachable, timed out). Says nothing about the session or the data.
  bool get isNetwork =>
      code == ApiErrorCodes.networkError || code == ApiErrorCodes.timeout;

  /// Worth retrying for a READ: no answer at all, or a gateway/availability error. A real answer (4xx, validation,
  /// conflict …) is never retried, and neither is any write.
  bool get isTransient =>
      isNetwork || status == 502 || status == 503 || status == 504;

  String? issueFor(String path) {
    for (final d in details) {
      if (d.path == path) return d.message;
    }
    return null;
  }

  @override
  String toString() =>
      'ApiException($status $code: $message${requestId == null ? '' : ' [$requestId]'})';
}
