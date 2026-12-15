/**
 * SyncPill (top bar, every screen, every width) + SyncCard (sidebar/drawer),
 * two presentations of one SyncStateDto (spec §6.2, §6.3).
 * The *View components are pure (props in) so all 6 phases are unit-tested.
 */
import { useTranslation } from 'react-i18next';
import type { SyncStateDto } from '@mc/types';
import { RefreshIcon } from '@hugeicons/core-free-icons';
import { Icon } from '../components/ui/icon.tsx';
import { Button } from '../components/ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger, Tooltip } from '../components/ui/overlay.tsx';
import { ProgressBar } from '../components/ui/misc.tsx';
import { cn } from '../lib/utils.ts';
import { describeSync, TONE_CLASSES, type SyncView } from './sync-view.ts';
import { useSync } from './SyncProvider.tsx';

function StateIcon({ view, size }: { view: SyncView; size: number }) {
  return (
    <Icon
      icon={view.icon}
      size={size}
      className={cn('shrink-0', view.spinning && 'animate-spin [animation-duration:1s] motion-reduce:animate-none')}
    />
  );
}

export interface SyncCardViewProps {
  state: SyncStateDto;
  client: 'web' | 'desktop';
  onSyncNow: () => void;
  onReconnect: () => void;
  syncDisabledReason?: string | null;
  /** In the popover: title + extra actions. */
  variant?: 'card' | 'popover';
  className?: string;
}

export function SyncCardView({ state, client, onSyncNow, onReconnect, syncDisabledReason, variant = 'card', className }: SyncCardViewProps) {
  const { t } = useTranslation();
  const view = describeSync(t, state, { client });
  const progress = state.phase === 'syncing' && state.progress && state.progress.total > 0 ? state.progress : null;
  const disabled = view.action === 'syncNow' && !!syncDisabledReason;

  let action: React.ReactNode = null;
  if (view.action === 'reconnect') {
    action = (
      <Button variant="primary" className="w-full whitespace-normal py-2 text-center" onClick={onReconnect}>
        {t('sync.actions.reconnect')}
      </Button>
    );
  } else if (view.action === 'retry') {
    action = (
      <Button variant="secondary" className="w-full whitespace-normal py-2 text-center" onClick={onSyncNow} disabled={!!syncDisabledReason && state.phase !== 'error'}>
        <Icon icon={RefreshIcon} size={18} />
        {t('sync.actions.retry')}
      </Button>
    );
  } else if (view.action === 'syncNow') {
    const btn = (
      <Button
        variant="secondary"
        className="w-full whitespace-normal py-2 text-center"
        onClick={disabled ? undefined : onSyncNow}
        aria-disabled={disabled || undefined}
        aria-describedby={disabled ? `sync-disabled-${variant}` : undefined}
      >
        <Icon icon={RefreshIcon} size={18} />
        {t('sync.actions.syncNow')}
      </Button>
    );
    action = (
      <>
        {disabled ? <Tooltip content={syncDisabledReason}>{btn}</Tooltip> : btn}
        {disabled && (
          <span id={`sync-disabled-${variant}`} className="sr-only">
            {syncDisabledReason}
          </span>
        )}
      </>
    );
  }

  return (
    <div className={cn('flex flex-col gap-2.5 rounded-xl p-4', TONE_CLASSES[view.tone], className)} data-phase={state.phase}>
      {variant === 'popover' && <h2 className="text-caption font-bold uppercase tracking-wide opacity-90">{t('sync.popoverTitle')}</h2>}
      <p className="flex items-center gap-2 text-caption font-bold">
        <StateIcon view={view} size={18} />
        <span>{view.label}</span>
      </p>
      <div className="flex flex-col gap-1 text-caption">
        {view.detail.map((d, i) => (
          <p key={i}>{d}</p>
        ))}
      </div>
      {progress && (
        <ProgressBar
          value={(progress.done / progress.total) * 100}
          label={t('sync.detail.syncingProgress', { done: progress.done, total: progress.total })}
          trackClassName="bg-card"
          fillClassName="bg-info"
          height={6}
        />
      )}
      {state.conflicts.length > 0 && (
        <div className="flex flex-col gap-1 rounded-lg bg-card p-2 text-caption text-foreground">
          <p className="font-bold">{t('sync.detail.conflicts', { count: state.conflicts.length })}</p>
          <ul className="list-disc ps-4">
            {state.conflicts.map((c, i) => (
              <li key={i}>
                <strong>{c.label}</strong> — {c.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {action}
    </div>
  );
}

export interface SyncPillViewProps {
  state: SyncStateDto;
  client: 'web' | 'desktop';
  expanded?: boolean;
  className?: string;
}

/** The pill button face. Text is never dropped; only shortened on phones. */
export function SyncPillFace({ state, client, className }: SyncPillViewProps) {
  const { t } = useTranslation();
  const view = describeSync(t, state, { client });
  const n = state.pendingCount;
  return (
    <span
      className={cn(
        'inline-flex h-9 items-center gap-2 rounded-full px-3 text-body-sm font-semibold whitespace-nowrap',
        TONE_CLASSES[view.tone],
        className,
      )}
    >
      <StateIcon view={view} size={18} />
      <span className="md:hidden">{view.short}</span>
      <span className="hidden md:inline">{view.label}</span>
      {/* Accessible name = visible text + the full wording (WCAG 2.5.3). */}
      {view.short !== view.label && <span className="sr-only md:hidden"> ({view.label})</span>}
      {(state.phase === 'offline' || state.phase === 'error') && n > 0 && (
        <span className="sr-only">, {t('sync.pill.pending', { count: n })}</span>
      )}
    </span>
  );
}

/** Connected pill: opens a popover with the SyncCard + actions. */
export function SyncPill({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { state, client, syncNow, openReauth, syncDisabledReason } = useSync();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="dialog"
          data-testid="sync-pill"
          data-phase={state.phase}
          className={cn('inline-flex min-h-11 items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring', className)}
        >
          <span className="sr-only">{t('sync.ariaPrefix')} </span>
          <SyncPillFace state={state} client={client} />
          <span className="sr-only">{t('sync.ariaSuffix')}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={t('sync.popoverTitle')} className="p-0">
        <SyncCardView
          state={state}
          client={client}
          onSyncNow={syncNow}
          onReconnect={openReauth}
          syncDisabledReason={syncDisabledReason}
          variant="popover"
          className="rounded-lg"
        />
      </PopoverContent>
    </Popover>
  );
}

/** Connected card (sidebar bottom / phone drawer). */
export function SyncCard({ className }: { className?: string }) {
  const { state, client, syncNow, openReauth, syncDisabledReason } = useSync();
  return (
    <SyncCardView
      state={state}
      client={client}
      onSyncNow={syncNow}
      onReconnect={openReauth}
      syncDisabledReason={syncDisabledReason}
      className={className}
    />
  );
}
