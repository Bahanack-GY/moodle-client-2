/**
 * The four data states every screen implements (spec §5 "States").
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircleIcon, RefreshIcon, WifiOff01Icon } from '@hugeicons/core-free-icons';
import { Icon, type IconSvg } from './icon.tsx';
import { Button } from './button.tsx';
import { errorCode, errorMessage } from '../../api/errors.ts';
import { cn } from '../../lib/utils.ts';
import { formatShortDate, formatTime } from '../../lib/format.ts';

export function EmptyState({ icon, title, body, action, className }: { icon: IconSvg; title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-4 py-10 text-center', className)}>
      <span className="flex size-20 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon icon={icon} size={40} />
      </span>
      <p className="text-subsection">{title}</p>
      {body && <p className="max-w-md text-body-sm text-muted-foreground">{body}</p>}
      {action}
    </div>
  );
}

export function ErrorPanel({ error, onRetry, title, className }: { error: unknown; onRetry?: () => void; title?: ReactNode; className?: string }) {
  const { t } = useTranslation();
  const code = errorCode(error);
  return (
    <div role="alert" className={cn('flex flex-col gap-3 rounded-xl bg-destructive-subtle p-4 text-destructive-subtle-foreground sm:flex-row sm:items-center', className)}>
      <Icon icon={AlertCircleIcon} size={24} className="shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-body-sm font-bold">{title ?? t('common.errorTitle')}</p>
        <p className="text-body-sm">{errorMessage(t, error)}</p>
        {code && code !== 'NETWORK' && code !== 'UNKNOWN' && <p className="text-caption">{t('common.errorCode', { code })}</p>}
      </div>
      {onRetry && (
        <Button variant="outline" onClick={onRetry} className="shrink-0 border-destructive-subtle-foreground text-destructive-subtle-foreground hover:bg-card">
          <Icon icon={RefreshIcon} size={18} />
          {t('common.retry')}
        </Button>
      )}
    </div>
  );
}

export function OfflineBanner({ savedAt, children, className }: { savedAt?: string | null; children?: ReactNode; className?: string }) {
  const { t } = useTranslation();
  return (
    <div role="note" className={cn('flex items-start gap-2.5 rounded-xl bg-offline-subtle px-4 py-3 text-body-sm font-semibold text-offline', className)}>
      <Icon icon={WifiOff01Icon} size={20} className="mt-px shrink-0" />
      <span>
        {children ?? (savedAt ? t('common.offlineBanner', { date: formatShortDate(savedAt), time: formatTime(savedAt) }) : t('common.offlineBannerNoDate'))}
      </span>
    </div>
  );
}

/** "Le chargement prend plus de temps que prévu…" after 10 s. */
export function LoadingHint({ delay = 10_000 }: { delay?: number }) {
  const { t } = useTranslation();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), delay);
    return () => clearTimeout(id);
  }, [delay]);
  return (
    <p role="status" className="text-body-sm text-muted-foreground">
      {slow ? t('common.loadingSlow') : <span className="sr-only">{t('common.loading')}</span>}
    </p>
  );
}
