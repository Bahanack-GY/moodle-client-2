/**
 * Calls (ADR-010): one call at a time for the whole signed-in shell, so a call
 * survives navigation (it shrinks into a floating window). Mounted by AppShell.
 *  - signalling arrives through the realtime inbox (callBus);
 *  - the LiveKit room UI (CallWindow, with livekit-client) is a lazy chunk,
 *    fetched only when a call starts or rings;
 *  - while the full call view is open, the rest of the app is `inert`.
 */
import { Component, createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CallMedia } from '@mc/types';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { errorMessage } from '../../api/errors.ts';
import { isApiError } from '../../api/client.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { callBus } from './call-bus.ts';
import { callReducer, initialCallState, isBusy, type CallPeer, type CallState } from './call-state.ts';
import { isRingtoneMuted, playTone, setRingtoneMuted } from './ringtone.ts';
import { IncomingCall } from './IncomingCall.tsx';

const loadWindow = () => import('./CallWindow.tsx');
const CallWindow = lazy(loadWindow);

interface CallsContextValue {
  state: CallState;
  /** Calls need the network (and, on the server, LiveKit). */
  available: boolean;
  /** Why the call buttons are disabled, or null. */
  unavailableReason: string | null;
  start: (peer: CallPeer, media: CallMedia) => void;
  accept: () => void;
  decline: () => void;
  hangup: () => void;
  /** The other person reached the call room. */
  remoteJoined: () => void;
  minimised: boolean;
  setMinimised: (v: boolean) => void;
  ringtoneMuted: boolean;
  setRingtoneMuted: (v: boolean) => void;
}

const CallsContext = createContext<CallsContextValue | null>(null);

export function useCalls(): CallsContextValue | null {
  return useContext(CallsContext);
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { online, announce } = useSync();
  const me = user?.moodleUserId ?? -1;
  const [state, dispatch] = useReducer(callReducer, initialCallState);
  const [minimised, setMinimised] = useState(false);
  const [muted, setMuted] = useState(isRingtoneMuted);
  const stateRef = useRef(state);
  stateRef.current = state;

  // ---------------- signalling in ----------------
  useEffect(
    () =>
      callBus.on((e) => {
        if (e.kind === 'call') dispatch({ type: 'event', event: e.event, me });
        else
          void endpoints.calls
            .current()
            .then((r) => dispatch({ type: 'current', call: r.call, me }))
            .catch(() => {});
      }),
    [me],
  );

  // Safety net if the "ended" packet is lost: a ringing call is over after ringUntil (+ margin).
  useEffect(() => {
    if ((state.phase !== 'incoming' && state.phase !== 'outgoing') || !state.call) return;
    const ms = Date.parse(state.call.ringUntil) - Date.now() + 5_000;
    const id = setTimeout(() => {
      void endpoints.calls
        .current()
        .then((r) => dispatch({ type: 'current', call: r.call, me }))
        .catch(() => dispatch({ type: 'event', event: { type: 'ended', call: { ...stateRef.current.call!, status: 'ended', endReason: 'missed' } }, me }));
    }, Math.max(1_000, ms));
    return () => clearTimeout(id);
  }, [state.phase, state.call, me]);

  // ---------------- ringtone ----------------
  useEffect(() => {
    if (muted) return;
    if (state.phase === 'incoming') return playTone('incoming');
    if (state.phase === 'outgoing' && state.call) return playTone('ringback');
    return undefined;
  }, [state.phase, state.call, muted]);

  // ---------------- ending ----------------
  const prevPhase = useRef(state.phase);
  useEffect(() => {
    const prev = prevPhase.current;
    prevPhase.current = state.phase;
    if (state.phase === 'incoming' && prev !== 'incoming') void loadWindow(); // be ready to answer
    if (state.phase === 'outgoing' || state.phase === 'incoming') setMinimised(false);
    if (state.phase !== 'ended' || prev === 'ended') return;
    // The call line lands in the conversation (realtime + refetch as a fallback).
    void qc.invalidateQueries({ queryKey: qk.chatAll });
    const name = state.peer?.name ?? '';
    const r = state.endedReason;
    const msg =
      r === 'failed'
        ? t('calls.ended.failed') // the precise reason was already shown when the request failed
        : r === 'elsewhere'
          ? t('calls.ended.elsewhere')
          : r === 'busy'
            ? t('calls.ended.busy', { name })
            : r === 'missed' && state.role === 'caller'
              ? t('calls.ended.noAnswer', { name })
              : r === 'missed'
                ? t('calls.ended.missed', { name })
                : r === 'declined' && state.role === 'caller'
                  ? t('calls.ended.declined', { name })
                  : t('calls.ended.completed');
    announce(msg);
    // Incoming calls that were never answered need no summary window: just a notice.
    const quiet = state.role === 'callee' && !state.join;
    if (quiet && r !== 'declined') toast(msg);
    const id = setTimeout(() => dispatch({ type: 'dismiss' }), quiet ? 0 : 2_500);
    return () => clearTimeout(id);
  }, [state.phase, state.endedReason, state.peer, state.role, state.join, qc, t, announce]);

  // ---------------- actions ----------------
  const start = useCallback(
    (peer: CallPeer, media: CallMedia) => {
      if (isBusy(stateRef.current)) return;
      dispatch({ type: 'start', peer, media });
      void loadWindow();
      endpoints.calls
        .start({ calleeMoodleUserId: peer.moodleUserId, media })
        .then((join) => dispatch({ type: 'started', join }))
        .catch((err: unknown) => {
          const code = isApiError(err) ? String(err.code) : 'UNKNOWN';
          dispatch({ type: 'failed', code });
          toast.error(errorMessage(t, err));
        });
    },
    [t],
  );

  const accept = useCallback(() => {
    const s = stateRef.current;
    if (s.phase !== 'incoming' || !s.call) return;
    dispatch({ type: 'accept' });
    endpoints.calls
      .accept(s.call.id)
      .then((join) => dispatch({ type: 'joined', join }))
      .catch((err: unknown) => dispatch({ type: 'failed', code: isApiError(err) ? String(err.code) : 'UNKNOWN' }));
  }, []);

  const decline = useCallback(() => {
    const s = stateRef.current;
    if (s.phase !== 'incoming' || !s.call) return;
    dispatch({ type: 'hangup' });
    void endpoints.calls.decline(s.call.id).catch(() => {});
  }, []);

  const hangup = useCallback(() => {
    const s = stateRef.current;
    if (!isBusy(s)) return;
    dispatch({ type: 'hangup' });
    if (s.call) void endpoints.calls.hangup(s.call.id).catch(() => {});
  }, []);

  const remoteJoined = useCallback(() => dispatch({ type: 'remote-joined' }), []);

  // A bug in the call window must never take the whole app down: end the call, say so.
  const onWindowError = useCallback(() => {
    hangup();
    toast.error(t('calls.ended.failed'));
  }, [hangup, t]);

  // Signing out ends the call.
  useEffect(() => {
    if (!user && isBusy(stateRef.current)) hangup();
  }, [user, hangup]);

  const setRingtone = useCallback((v: boolean) => {
    setRingtoneMuted(v);
    setMuted(v);
  }, []);

  const value = useMemo<CallsContextValue>(
    () => ({
      state,
      available: online,
      unavailableReason: online ? null : t('calls.unavailableOffline'),
      start,
      accept,
      decline,
      hangup,
      remoteJoined,
      minimised,
      setMinimised,
      ringtoneMuted: muted,
      setRingtoneMuted: setRingtone,
    }),
    [state, online, t, start, accept, decline, hangup, remoteJoined, minimised, muted, setRingtone],
  );

  // The window stays a moment after the end to show the summary (not for a call that only rang here).
  const showWindow = state.phase === 'outgoing' || state.phase === 'accepting' || state.phase === 'active' || (state.phase === 'ended' && (state.role === 'caller' || state.join !== null));
  const fullscreen = showWindow && !minimised;

  return (
    <CallsContext.Provider value={value}>
      <div inert={fullscreen || undefined}>{children}</div>
      {state.phase === 'incoming' && <IncomingCall />}
      {showWindow && (
        <CallErrorBoundary key={state.call?.id ?? 'call'} onError={onWindowError}>
          <Suspense fallback={null}>
            <CallWindow />
          </Suspense>
        </CallErrorBoundary>
      )}
    </CallsContext.Provider>
  );
}

/** Contains a crash of the call window (the rest of the app keeps working). */
class CallErrorBoundary extends Component<{ children: ReactNode; onError: (err: unknown) => void }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(err: unknown) {
    console.error('[calls] call window crashed', err);
    this.props.onError(err);
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
