import { ApiErrorCode } from '@mc/types';
import type { TFunction } from 'i18next';
import { isApiError } from '../api/client.ts';

export interface LoginErrorView {
  message: string;
  /** Technical code shown in caption for support (never a URL/host). */
  code: string | null;
  /** Credential error: clear + focus the password. */
  credentials: boolean;
  /** Not the user's fault: offer "Réessayer". */
  retryable: boolean;
  /** A local profile exists: offer "Continuer hors ligne". */
  offerOffline: boolean;
  /** Offer "Ouvrir Moodle" (password change required). */
  openMoodle: boolean;
  /** A teacher application waits for review (ADR-013): informative, not an error. */
  pending?: boolean;
}

/**
 * Spec §7.5: every login failure gets a plain-language message chosen from the
 * error `code` (and Moodle's errorcode in `details` for MOODLE_ERROR).
 */
export function loginError(
  t: TFunction,
  err: unknown,
  ctx: { hasLocalProfiles: boolean; localLogin: boolean; online: boolean },
): LoginErrorView {
  const base: LoginErrorView = { message: '', code: null, credentials: false, retryable: false, offerOffline: false, openMoodle: false };
  if (!isApiError(err)) return { ...base, message: t('errors.code.UNKNOWN') };
  const code = String(err.code);
  const details = err.details ?? [];

  if (err.isNetwork || code === ApiErrorCode.MOODLE_UNREACHABLE || code === ApiErrorCode.CENTRAL_UNREACHABLE) {
    if (!ctx.online && !ctx.hasLocalProfiles) return { ...base, message: t('errors.login.offlineFirstLogin') };
    if (ctx.hasLocalProfiles) return { ...base, message: t('errors.login.unreachableWithProfile'), retryable: true, offerOffline: true };
    return { ...base, message: t('errors.code.MOODLE_UNREACHABLE'), retryable: true };
  }
  if (code === ApiErrorCode.INVALID_CREDENTIALS) {
    return {
      ...base,
      message: ctx.localLogin ? t('errors.login.wrongLocalPassword') : t('errors.code.INVALID_CREDENTIALS'),
      credentials: true,
      code: 'invalidlogin',
    };
  }
  if (code === ApiErrorCode.TOO_MANY_ATTEMPTS || code === ApiErrorCode.RATE_LIMITED || err.status === 429) {
    return { ...base, message: t('errors.login.tooManyAttempts') };
  }
  if (code === ApiErrorCode.MOODLE_ERROR) {
    if (details.includes('suspended')) return { ...base, message: t('errors.login.suspended'), code: 'suspended' };
    if (details.includes('forcepasswordchange')) {
      return { ...base, message: t('errors.login.passwordChangeRequired'), code: 'forcepasswordchange', openMoodle: true };
    }
    if (details.some((d) => /enablewsdescription|servicenotavailable|webservice/i.test(d))) {
      return { ...base, message: t('errors.login.appAccessDisabled'), code: details[0] ?? null };
    }
    return { ...base, message: t('errors.code.MOODLE_ERROR'), retryable: true, code: details[0] ?? 'MOODLE_ERROR' };
  }
  // ADR-013: the password matched a teacher application that isn't approved.
  if (code === ApiErrorCode.REGISTRATION_PENDING) return { ...base, message: t('errors.code.REGISTRATION_PENDING'), pending: true };
  if (code === ApiErrorCode.REGISTRATION_REJECTED) {
    return { ...base, message: details[0] ? t('errors.login.registrationRejectedReason', { reason: details[0] }) : t('errors.code.REGISTRATION_REJECTED') };
  }
  if (code === ApiErrorCode.VALIDATION_FAILED) return { ...base, message: t('errors.code.VALIDATION_FAILED') };
  if (code === ApiErrorCode.DEVICE_NOT_LINKED) return { ...base, message: t('errors.code.DEVICE_NOT_LINKED') };
  if (code === ApiErrorCode.FORBIDDEN) return { ...base, message: t('errors.code.FORBIDDEN') };
  if (code === ApiErrorCode.MOODLE_REAUTH_REQUIRED) return { ...base, message: t('errors.code.MOODLE_REAUTH_REQUIRED'), credentials: true };
  if (code === ApiErrorCode.UNAUTHENTICATED) return { ...base, message: t('errors.code.UNAUTHENTICATED') };
  return { ...base, message: t('errors.unknownWithCode', { code }), retryable: true };
}
