/**
 * Server-wide announcement (GET /config/public, no auth), shown on the login
 * page and at the top of the app. Dismissible per announcement text for the
 * session. Renders nothing when there is no announcement or on error.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Cancel01Icon, Megaphone01Icon } from '@hugeicons/core-free-icons';
import { usePublicConfig } from '../api/queries.ts';
import { Icon } from './ui/icon.tsx';
import { Button } from './ui/button.tsx';
import { cn } from '../lib/utils.ts';

const KEY = 'mc:announcement-dismissed';

function readDismissed(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function AnnouncementBanner({ className }: { className?: string }) {
  const { t } = useTranslation();
  const q = usePublicConfig();
  const [dismissed, setDismissed] = useState<string | null>(readDismissed);
  const text = q.data?.announcement?.trim();
  if (!text || dismissed === text) return null;

  const dismiss = () => {
    setDismissed(text);
    try {
      sessionStorage.setItem(KEY, text);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      role="status"
      data-testid="announcement"
      className={cn('flex items-start gap-3 rounded-xl bg-info-subtle py-2 ps-4 pe-1 text-info-subtle-foreground', className)}
    >
      <Icon icon={Megaphone01Icon} className="mt-2.5 shrink-0" />
      <p className="min-w-0 flex-1 py-2 text-body-sm font-semibold whitespace-pre-line wrap-anywhere">
        <span className="sr-only">{t('admin.banner.label')}&nbsp;: </span>
        {text}
      </p>
      <Button variant="ghost" size="icon" onClick={dismiss} aria-label={t('admin.banner.dismiss')} className="shrink-0 hover:bg-card">
        <Icon icon={Cancel01Icon} />
      </Button>
    </div>
  );
}
