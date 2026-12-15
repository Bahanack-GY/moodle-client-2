/** Moodle answered, but with an error (it signals errors as HTTP 200 + JSON). */
export class MoodleApiError extends Error {
  constructor(
    readonly errorcode: string,
    message: string,
    readonly exception?: string,
  ) {
    super(message);
    this.name = 'MoodleApiError';
  }

  /** The user's token is no longer accepted: they must reconnect (S11). */
  get isTokenError(): boolean {
    return TOKEN_ERROR_CODES.has(this.errorcode);
  }

  /** Wrong username/password at /login/token.php. */
  get isInvalidLogin(): boolean {
    return this.errorcode === 'invalidlogin';
  }
}

/** Moodle could not be reached at all (network down, timeout, 5xx, not JSON). */
export class MoodleUnreachableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MoodleUnreachableError';
  }
}

const TOKEN_ERROR_CODES = new Set([
  'invalidtoken',
  'invalidtokenexpired',
  'tokenexpired',
  'requireloginerror',
]);
