/**
 * SyncStateDto -> what the SyncPill / SyncCard show (spec §6.1 + decision 7:
 * 'error' is its own state). Pure, so every phase is unit-tested.
 */
import type { TFunction } from 'i18next';
import type { SyncPhase, SyncStateDto } from '@mc/types';
import {
  AlertCircleIcon,
  CloudCheckIcon,
  CloudUploadIcon,
  LockKeyIcon,
  RefreshIcon,
  WifiOff01Icon,
} from '@hugeicons/core-free-icons';
import type { IconSvg } from '../components/ui/icon.tsx';
import { formatShortDate, formatTime, isSameDay } from '../lib/format.ts';

export type SyncTone = 'destructive' | 'offline' | 'info' | 'warning' | 'success';
export type SyncAction = 'reconnect' | 'retry' | 'syncNow' | 'none';

export interface SyncView {
  phase: SyncPhase;
  icon: IconSvg;
  tone: SyncTone;
  /** Full pill label. */
  label: string;
  /** Phone / <360px label — never empty. */
  short: string;
  /** SyncCard secondary text. */
  detail: string[];
  action: SyncAction;
  /** Accessible name of the pill. */
  ariaLabel: string;
  spinning: boolean;
}

export const TONE_CLASSES: Record<SyncTone, string> = {
  destructive: 'bg-destructive-subtle text-destructive-subtle-foreground',
  offline: 'bg-offline-subtle text-offline',
  info: 'bg-info-subtle text-info-subtle-foreground',
  warning: 'bg-warning-subtle text-warning-subtle-foreground',
  success: 'bg-success-subtle text-success-subtle-foreground',
};

function syncedLabel(t: TFunction, at: string | null, now: Date): string {
  if (!at) return t('sync.pill.neverSynced');
  const d = new Date(at);
  return isSameDay(d, now)
    ? t('sync.pill.syncedAt', { time: formatTime(d) })
    : t('sync.pill.syncedOn', { date: formatShortDate(d), time: formatTime(d) });
}

export function describeSync(
  t: TFunction,
  s: SyncStateDto,
  opts: { client: 'web' | 'desktop'; now?: Date } = { client: 'desktop' },
): SyncView {
  const now = opts.now ?? new Date();
  const web = opts.client === 'web';
  const n = s.pendingCount;
  const last = s.lastSyncedAt ? formatTime(s.lastSyncedAt) : null;

  let v: Omit<SyncView, 'ariaLabel'>;
  switch (s.phase) {
    case 'reauth':
      v = {
        phase: 'reauth', icon: LockKeyIcon, tone: 'destructive', spinning: false,
        label: t('sync.pill.reauth'), short: t('sync.short.reauth'),
        detail: [n > 0 ? t('sync.detail.reauth', { count: n }) : t('sync.detail.reauthNone')],
        action: 'reconnect',
      };
      break;
    case 'offline':
      v = {
        phase: 'offline', icon: WifiOff01Icon, tone: 'offline', spinning: false,
        label: t('sync.pill.offline'), short: t('sync.short.offline'),
        detail: web
          ? [t('sync.detail.webOffline')]
          : [
              last ? t('sync.detail.offline', { time: last }) : t('sync.detail.offlineNever'),
              ...(n > 0 ? [t('sync.detail.offlinePending', { count: n })] : []),
              t('sync.detail.resumesAutomatically'),
            ],
        action: 'none',
      };
      break;
    case 'syncing':
      v = {
        phase: 'syncing', icon: RefreshIcon, tone: 'info', spinning: true,
        label: t('sync.pill.syncing'), short: t('sync.short.syncing'),
        detail: [
          s.progress && s.progress.total > 0
            ? t('sync.detail.syncingProgress', { done: s.progress.done, total: s.progress.total })
            : t('sync.detail.syncingCourses'),
        ],
        action: 'syncNow',
      };
      break;
    case 'pending':
      v = {
        phase: 'pending', icon: CloudUploadIcon, tone: 'warning', spinning: false,
        label: t('sync.pill.pending', { count: n }), short: t('sync.short.pending', { count: n }),
        detail: [t('sync.detail.pending')],
        action: 'syncNow',
      };
      break;
    case 'error':
      v = {
        phase: 'error', icon: AlertCircleIcon, tone: 'destructive', spinning: false,
        label: t('sync.pill.error'), short: t('sync.short.error'),
        detail: [
          s.lastError ?? t('sync.detail.error'),
          ...(s.nextRetryAt ? [t('sync.detail.errorRetryAt', { time: formatTime(s.nextRetryAt) })] : []),
          ...(n > 0 ? [t('sync.detail.offlinePending', { count: n })] : []),
        ],
        action: 'retry',
      };
      break;
    case 'synced':
    default:
      v = web
        ? {
            phase: 'synced', icon: CloudCheckIcon, tone: 'success', spinning: false,
            label: t('sync.pill.online'), short: t('sync.short.online'),
            detail: [t('sync.detail.webOnline')], action: 'syncNow',
          }
        : {
            phase: 'synced', icon: CloudCheckIcon, tone: 'success', spinning: false,
            label: syncedLabel(t, s.lastSyncedAt, now),
            short: last ? t('sync.short.synced', { time: last }) : t('sync.pill.neverSynced'),
            detail: [t('sync.detail.synced')], action: 'syncNow',
          };
  }
  // Offline with pending items: the pill reads "Hors ligne", the accessible
  // name adds the count (spec §6.1).
  const stateText =
    (s.phase === 'offline' || s.phase === 'error') && n > 0 ? `${v.label}, ${t('sync.pill.pending', { count: n })}` : v.label;
  return { ...v, ariaLabel: t('sync.ariaLabel', { state: stateText }) };
}
