/**
 * API error codes and their HTTP status. Clients (web, Flutter) branch on `code`, never on
 * `message`. See docs/API_CONVENTIONS.md. The Flutter app mirrors this list in
 * App/lib/core/network/api_error_codes.dart — update both together.
 */
export const ERROR_CODES = Object.freeze({
  BAD_REQUEST: { status: 400, message: 'Malformed request' },
  VALIDATION_ERROR: { status: 422, message: 'Invalid request' },
  UNAUTHENTICATED: { status: 401, message: 'Authentication required' },
  TOKEN_EXPIRED: { status: 401, message: 'Access token expired' },
  INVALID_CREDENTIALS: { status: 401, message: 'Invalid email or password' },
  INVALID_REFRESH_TOKEN: { status: 401, message: 'Refresh token is invalid or expired' },
  SESSION_REVOKED: { status: 401, message: 'Session is no longer valid' },
  FORBIDDEN: { status: 403, message: 'You do not have permission to perform this action' },
  ACCOUNT_LOCKED: { status: 403, message: 'Account is temporarily locked' },
  ACCOUNT_INACTIVE: { status: 403, message: 'Account is not active' },
  PASSWORD_CHANGE_REQUIRED: { status: 403, message: 'Password change required' },
  ORIGIN_NOT_ALLOWED: { status: 403, message: 'Origin not allowed' },
  NOT_FOUND: { status: 404, message: 'Resource not found' },
  CONFLICT: { status: 409, message: 'Request conflicts with current state' },
  PAYLOAD_TOO_LARGE: { status: 413, message: 'Request payload too large' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, message: 'Unsupported media type' },
  RATE_LIMITED: { status: 429, message: 'Too many requests' },
  INTERNAL_ERROR: { status: 500, message: 'Internal server error' },
  SERVICE_UNAVAILABLE: { status: 503, message: 'Service temporarily unavailable' },
});

export const ERROR_CODE_NAMES = Object.freeze(Object.keys(ERROR_CODES));
