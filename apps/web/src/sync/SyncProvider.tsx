/**
 * One sync state machine for the whole shell (spec §6).
 *  - desktop: GET /sync/status polled every 5 s (1 s while syncing), POST /sync/now.
 *  - web: no local store, so the state is connectivity to central
 *    (navigator.onLine + /health probe + request outcomes); "Synchroniser
 *    maintenant" = POST /courses/refresh.
 * Also owns: the S11 re-auth dialog, and the single polite live region.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { SyncPhase, SyncStateDto } from '@mc/types';
import { ApiErrorCode } from '@mc/types';
import { isApiError, onApiEvent } from '../api/client.ts';
import { endpoints } from '../api/endpoints.ts';
import { qk } from '../api/queries.ts';
import { errorMessage } from '../api/errors.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { getRuntime } from '../runtime.ts';
import { formatTime } from '../lib/format.ts';
import { ReauthDialog } from './ReauthDialog.tsx';

interface SyncContextValue {
  state: SyncStateDto;
  client: 'web' | 'desktop';
  /** Network actions (download, open in browser, refresh) are possible. */
  online: boolean;
  syncNow: () => void;
  /** Why "Synchroniser maintenant" is disabled, or null. */
  syncDisabledReason: string | null;
  openReauth: () => void;
  /** Polite announcement through the shell's single live region. */
  announce: (msg: string) => void;
  politeMessage: string;
  alertMessage: string;
}

const SyncContext = createContext<SyncContextValue | null>(null);

const EMPTY: SyncStateDto = {
  phase: 'synced',
  pendingCount: 0,
  lastSyncedAt: null,
  lastError: null,
  nextRetryAt: null,
  progress: null,
  conflicts: [],
};

function useWebState(enabled: boolean) {
  const [navOnline, setNavOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [reachable, setReachable] = useState(true);
  const [lastContact, setLastContact] = useState<string | null>(() => new Date().toISOString());

  useEffect(() => {
    if (!enabled) return;
    const on = () => setNavOnline(true);
    const off = () => setNavOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    const a = onApiEvent('network-error', () => setReachable(false));
    const b = onApiEvent('network-ok', () => {
      setReachable(true);
      setLastContact(new Date().toISOString());
    });
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      a();
      b();
    };
  }, [enabled]);

  const health = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => endpoints.health(signal),
    enabled,
    refetchInterval: reachable && navOnline ? 30_000 : 10_000,
    retry: false,
  });
  useEffect(() => {
    if (health.isSuccess) {
      setReachable(true);
      setLastContact(new Date().toISOString());
    } else if (health.isError) setReachable(false);
  }, [health.isSuccess, health.isError, health.dataUpdatedAt, health.errorUpdatedAt]);

  return { online: navOnline && reachable, lastContact };
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user, setUser } = useAuth();
  const client = getRuntime().client;
  const desktop = client === 'desktop';

  // ---------------- raw state ----------------
  const status = useQuery({
    queryKey: qk.sync,
    queryFn: endpoints.syncStatus,
    enabled: desktop && !!user,
    refetchInterval: (q) => (q.state.data?.phase === 'syncing' ? 1000 : 5000),
    retry: false,
  });
  const web = useWebState(!desktop && !!user);
  const [reauthFlag, setReauthFlag] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [webSyncedAt, setWebSyncedAt] = useState<string | null>(null);

  const refresh = useMutation({
    mutationFn: endpoints.refreshCourses,
    onSuccess: () => {
      setWebError(null);
      setWebSyncedAt(new Date().toISOString());
      void qc.invalidateQueries();
    },
    onError: (e) => {
      if (isApiError(e) && e.code === ApiErrorCode.MOODLE_REAUTH_REQUIRED) return; // dialog handles it
      if (isApiError(e) && e.isNetwork) return; // shown as offline
      setWebError(errorMessage(t, e));
    },
  });
  const syncNowMut = useMutation({
    mutationFn: endpoints.syncNow,
    onSuccess: (s) => qc.setQueryData(qk.sync, s),
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.sync }),
  });

  const raw: SyncStateDto = useMemo(() => {
    if (desktop) {
      if (status.data) {
        if (status.isError && isApiError(status.error) && status.error.isNetwork) return { ...status.data, phase: 'offline' };
        return status.data;
      }
      if (status.isError) return { ...EMPTY, phase: 'offline' };
      return { ...EMPTY, phase: user?.moodleTokenExpired ? 'reauth' : 'synced' };
    }
    const phase: SyncPhase =
      user?.moodleTokenExpired || reauthFlag
        ? 'reauth'
        : !web.online
          ? 'offline'
          : refresh.isPending
            ? 'syncing'
            : webError
              ? 'error'
              : 'synced';
    return { ...EMPTY, phase, lastSyncedAt: webSyncedAt ?? web.lastContact, lastError: webError };
  }, [desktop, status.data, status.isError, status.error, user?.moodleTokenExpired, reauthFlag, web.online, web.lastContact, refresh.isPending, webError, webSyncedAt]);

  // ---------------- visual state: "Hors ligne" waits 2 s before replacing "Synchronisé" ----------------
  const [visual, setVisual] = useState<SyncStateDto>(raw);
  useEffect(() => {
    if (raw.phase === 'offline' && visual.phase === 'synced') {
      const id = setTimeout(() => setVisual(raw), 2000);
      return () => clearTimeout(id);
    }
    setVisual(raw);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw]);

  // When a desktop run finishes, refetch the data screens. Keyed on the run's
  // completion time, not on seeing "syncing": a short run (e.g. the first sync
  // after adding a profile) can start and end between two status polls.
  const lastRun = raw.lastSyncedAt ? String(raw.lastSyncedAt) : null;
  const prevRun = useRef<string | null>(lastRun);
  useEffect(() => {
    if (!desktop || lastRun === prevRun.current) return;
    prevRun.current = lastRun;
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== qk.sync[0] });
  }, [desktop, lastRun, qc]);

  // ---------------- re-auth (S11) ----------------
  const [reauthOpen, setReauthOpen] = useState(false);
  useEffect(
    () =>
      onApiEvent('reauth-required', () => {
        setReauthFlag(true);
        setReauthOpen(true);
      }),
    [],
  );
  const openReauth = useCallback(() => setReauthOpen(true), []);

  // ---------------- live regions (§6.4) ----------------
  const [politeMessage, setPolite] = useState('');
  const [alertMessage, setAlert] = useState('');
  const userTriggered = useRef(false);
  const announceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announce = useCallback((msg: string) => {
    // Re-set to empty first so the same text is announced again.
    setPolite('');
    setTimeout(() => setPolite(msg), 50);
  }, []);
  // Until the first real status arrives there is nothing to compare with.
  const ready = !desktop || !!status.data || status.isError;
  const lastAnnounced = useRef<{ phase: SyncPhase; pending: number } | null>(null);
  const alerted = useRef(false);

  useEffect(() => {
    if (!ready) return;
    const cur = visual;
    // First real state: compare against "Synchronisé" so a launch straight into
    // Hors ligne / Échec / Reconnexion requise is announced, but the initial
    // pending count is not.
    const prev = lastAnnounced.current ?? { phase: 'synced' as SyncPhase, pending: cur.pendingCount };
    if (lastAnnounced.current && prev.phase === cur.phase && prev.pending === cur.pendingCount) return;
    if (cur.phase === 'reauth') {
      if (!alerted.current) {
        alerted.current = true;
        setAlert(t('sync.announce.reauth'));
      }
      lastAnnounced.current = { phase: cur.phase, pending: cur.pendingCount };
      return;
    }
    alerted.current = false;
    let msg: string | null = null;
    if (prev.phase !== cur.phase) {
      if (cur.phase === 'offline') msg = t('sync.announce.offline');
      else if (cur.phase === 'syncing' && userTriggered.current) msg = t('sync.announce.syncing');
      else if (cur.phase === 'synced' && (userTriggered.current || prev.phase === 'offline' || prev.phase === 'reauth')) {
        msg = t('sync.announce.synced', { time: formatTime(cur.lastSyncedAt ?? new Date()) });
        userTriggered.current = false;
      } else if (cur.phase === 'error') msg = t('sync.announce.error');
    }
    if (!msg && cur.pendingCount > prev.pending && cur.phase !== 'offline') msg = t('sync.announce.pending');
    lastAnnounced.current = { phase: cur.phase, pending: cur.pendingCount };
    if (cur.phase === 'synced' || cur.phase === 'error' || cur.phase === 'offline') userTriggered.current = false;
    if (!msg) return;
    if (announceTimer.current) clearTimeout(announceTimer.current);
    // Debounce 1.5 s to absorb network flapping.
    announceTimer.current = setTimeout(() => announce(msg!), 1500);
  }, [visual, ready, t, announce]);

  // ---------------- actions ----------------
  const online = visual.phase !== 'offline';
  const busy = visual.phase === 'syncing' || refresh.isPending || syncNowMut.isPending;
  const syncDisabledReason = !online ? t('sync.actions.disabledOffline') : busy ? t('sync.actions.disabledSyncing') : null;

  const syncNow = useCallback(() => {
    if (visual.phase === 'reauth') {
      setReauthOpen(true);
      return;
    }
    if (syncDisabledReason) return;
    userTriggered.current = true;
    if (desktop) syncNowMut.mutate();
    else refresh.mutate();
  }, [visual.phase, syncDisabledReason, desktop, syncNowMut, refresh]);

  const onReconnected = useCallback(
    (u: typeof user) => {
      setReauthFlag(false);
      if (u) setUser(u);
      else if (user) setUser({ ...user, moodleTokenExpired: false });
      userTriggered.current = true;
      void qc.invalidateQueries();
      if (desktop) syncNowMut.mutate();
    },
    [setUser, user, qc, desktop, syncNowMut],
  );

  const value = useMemo<SyncContextValue>(
    () => ({ state: visual, client, online, syncNow, syncDisabledReason, openReauth, announce, politeMessage, alertMessage }),
    [visual, client, online, syncNow, syncDisabledReason, openReauth, announce, politeMessage, alertMessage],
  );

  return (
    <SyncContext.Provider value={value}>
      {children}
      {user && (
        <ReauthDialog
          open={reauthOpen}
          onOpenChange={setReauthOpen}
          username={user.username}
          name={user.name}
          onSuccess={onReconnected}
        />
      )}
    </SyncContext.Provider>
  );
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync outside SyncProvider');
  return ctx;
}

/** Network actions are possible (false => disable + "Indisponible hors ligne"). */
export function useOnline(): boolean {
  return useSync().online;
}

/** The single polite live region + the one-shot assertive alert (§6.4). */
export function SyncLiveRegions() {
  const { politeMessage, alertMessage } = useSync();
  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {politeMessage}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" className="sr-only">
        {alertMessage}
      </div>
    </>
  );
}
