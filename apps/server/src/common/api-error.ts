import { HttpException } from '@nestjs/common';
import type { ApiErrorBody, ApiErrorCode } from '@mc/types';

/**
 * Throw an HTTP error whose body carries a machine-readable code for clients.
 * `cause` keeps the original error (e.g. a MoodleApiError) so internal callers
 * can still inspect it after translation.
 */
export function apiError(statusCode: number, code: ApiErrorCode, message: string, cause?: unknown): HttpException {
  const body: ApiErrorBody = { statusCode, code, message };
  return new HttpException(body, statusCode, cause !== undefined ? { cause } : undefined);
}

/** The original error behind a translated HTTP error, if any. */
export function causeOf(err: unknown): unknown {
  return err instanceof HttpException ? (err.cause ?? err) : err;
}
