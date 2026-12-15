import { ApiErrorCode } from '@mc/types';
import type { TFunction } from 'i18next';
import { isApiError } from './client.ts';

const KNOWN = new Set<string>([...Object.values(ApiErrorCode), 'NETWORK']);

/** Is this code one the user can't fix (retry later)? */
export function isTransient(code: string): boolean {
  return code === ApiErrorCode.MOODLE_UNREACHABLE || code === ApiErrorCode.CENTRAL_UNREACHABLE || code === 'NETWORK';
}

/**
 * Plain-language message for any error, keyed on `code`. Unknown codes get the
 * generic message with the code appended for support. Never shows the server
 * message verbatim (it may contain hostnames — tweak T2).
 */
export function errorMessage(t: TFunction, err: unknown): string {
  const code = isApiError(err) ? String(err.code) : 'UNKNOWN';
  if (KNOWN.has(code)) return t(`errors.code.${code as ApiErrorCode | 'NETWORK'}` as const);
  if (code === 'UNKNOWN') return t('errors.code.UNKNOWN');
  return t('errors.unknownWithCode', { code });
}

export function errorCode(err: unknown): string | null {
  return isApiError(err) ? String(err.code) : null;
}

/** Same as errorMessage, for a bare code (per-item results of bulk endpoints). */
export function messageForCode(t: TFunction, code: string | null | undefined): string {
  if (code && KNOWN.has(code)) return t(`errors.code.${code as ApiErrorCode | 'NETWORK'}` as const);
  return code ? t('errors.unknownWithCode', { code }) : t('errors.code.UNKNOWN');
}
