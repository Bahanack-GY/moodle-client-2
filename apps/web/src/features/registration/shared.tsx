/**
 * Self-registration (ADR-013): the public layout of the sign-up pages (same
 * chrome as the login page), plus small helpers shared by the forms, the
 * catalogue and the review screens.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AlertCircleIcon, ArrowLeft01Icon, Cancel01Icon, CheckmarkCircle02Icon, Clock01Icon, WifiDisconnected01Icon } from '@hugeicons/core-free-icons';
import { ApiErrorCode, type EnrolmentRequestStatus } from '@mc/types';
import { isApiError } from '../../api/client.ts';
import { errorMessage } from '../../api/errors.ts';
import { Logo } from '../../components/shell/Logo.tsx';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { Chip, type ChipTone } from '../../components/ui/misc.tsx';
import { cn } from '../../lib/utils.ts';
import { LanguageMenu, ThemeToggle } from '../login/LoginPage.tsx';

/** navigator.onLine, live. Public pages have no SyncProvider. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function RegisterLayout({
  title,
  subtitle,
  back,
  wide,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  back?: { to: string; label: string };
  wide?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = `${title} · ${t('common.appName')}`;
  }, [title, t]);
  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-[67.5rem] flex-col gap-4 px-4 py-4 md:px-6 md:py-6 lg:py-8">
        <div className="flex items-center justify-end gap-1">
          <LanguageMenu />
          <ThemeToggle />
        </div>
        <main className="flex flex-1 flex-col items-center justify-center">
          <div
            className={cn(
              'w-full rounded-3xl bg-card p-6 text-card-foreground shadow-raised sm:rounded-4xl sm:px-12 sm:py-10 dark:border dark:border-border dark:shadow-none',
              wide ? 'max-w-[46rem]' : 'max-w-[30rem]',
            )}
          >
            <div className="flex flex-col gap-7">
              <Logo />
              {back && (
                <Link to={back.to} className="-my-3 inline-flex min-h-11 items-center gap-1.5 self-start text-body-sm font-semibold text-primary hover:underline">
                  <Icon icon={ArrowLeft01Icon} size={18} />
                  {back.label}
                </Link>
              )}
              <div className="flex flex-col gap-2">
                <h1 className="text-[1.875rem] leading-tight font-extrabold tracking-[-0.02em] sm:text-display">{title}</h1>
                {subtitle && <p className="text-body text-muted-foreground">{subtitle}</p>}
              </div>
              {children}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export function OfflineNote({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg bg-offline-subtle p-3 text-body-sm text-offline">
      <Icon icon={WifiDisconnected01Icon} size={20} className="mt-px shrink-0" />
      <span>{children}</span>
    </div>
  );
}

/** Form-level error: plain-language message for any API error code. */
export function FormError({ error, id, focusRef }: { error: unknown; id: string; focusRef?: React.Ref<HTMLDivElement> }) {
  const { t } = useTranslation();
  if (!error) return null;
  const closed = isApiError(error) && error.code === ApiErrorCode.REGISTRATION_CLOSED;
  return (
    <div ref={focusRef} id={id} role="alert" tabIndex={-1} className="flex items-start gap-2 rounded-lg bg-destructive-subtle p-3 text-body-sm text-destructive-subtle-foreground outline-none">
      <Icon icon={AlertCircleIcon} size={20} className="mt-px shrink-0" />
      <span>{closed ? t('registration.choice.closed') : errorMessage(t, error)}</span>
    </div>
  );
}

/** A 409 CONFLICT from sign-up names the field in `details` ("username" / "email"). */
export function takenField(err: unknown): 'username' | 'email' | null {
  if (!isApiError(err) || err.code !== ApiErrorCode.CONFLICT) return null;
  const d = err.details ?? [];
  return d.includes('email') ? 'email' : d.includes('username') ? 'username' : null;
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const REQUEST_TONE: Record<EnrolmentRequestStatus, { tone: ChipTone; icon: IconSvg }> = {
  PENDING: { tone: 'warning', icon: Clock01Icon },
  APPROVED: { tone: 'success', icon: CheckmarkCircle02Icon },
  REJECTED: { tone: 'destructive', icon: Cancel01Icon },
  CANCELLED: { tone: 'neutral', icon: Cancel01Icon },
};

export function RequestStatusChip({ status }: { status: EnrolmentRequestStatus }) {
  const { t } = useTranslation();
  const s = REQUEST_TONE[status];
  return (
    <Chip tone={s.tone} icon={s.icon}>
      {t(`registration.catalogue.status.${status}`)}
    </Chip>
  );
}
