/// Mirror of ERROR_CODES in packages/shared/src/error-codes.js. Clients branch on `code`, never on
/// the message text. Keep both lists in step (the shared list is authoritative).
abstract final class ApiErrorCodes {
  static const badRequest = 'BAD_REQUEST';
  static const validationError = 'VALIDATION_ERROR';
  static const unauthenticated = 'UNAUTHENTICATED';
  static const tokenExpired = 'TOKEN_EXPIRED';
  static const invalidCredentials = 'INVALID_CREDENTIALS';
  static const invalidRefreshToken = 'INVALID_REFRESH_TOKEN';
  static const sessionRevoked = 'SESSION_REVOKED';
  static const forbidden = 'FORBIDDEN';
  static const accountLocked = 'ACCOUNT_LOCKED';
  static const accountInactive = 'ACCOUNT_INACTIVE';
  static const passwordChangeRequired = 'PASSWORD_CHANGE_REQUIRED';
  static const notFound = 'NOT_FOUND';
  static const conflict = 'CONFLICT';
  static const rateLimited = 'RATE_LIMITED';
  static const internalError = 'INTERNAL_ERROR';
  static const serviceUnavailable = 'SERVICE_UNAVAILABLE';

  /// Client-side only (never sent by the server).
  static const networkError = 'NETWORK_ERROR';
  static const timeout = 'TIMEOUT';
  static const unexpectedResponse = 'UNEXPECTED_RESPONSE';

  /// A 401 with one of these means "refresh and retry"; anything else ends the session.
  static const recoverable = {tokenExpired, unauthenticated};

  /// These end the session immediately — refreshing cannot help.
  static const terminal = {sessionRevoked, accountInactive};
}
