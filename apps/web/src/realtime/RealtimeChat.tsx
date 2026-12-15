/**
 * Mounted once in the authenticated shell. Joins the user's realtime inbox
 * (receive-only) while signed in; renders nothing. If realtime is disabled or
 * unreachable nothing visible happens — sync/polling still delivers messages.
 *
 * Performance: the core and livekit-client (≈570 kB) are loaded only once the
 * first screens are done (10 s after sign-in, at the next idle moment), so they never
 * compete with the dashboard's first paint.
 */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider.tsx';
import { endpoints } from '../api/endpoints.ts';
import { getRuntime } from '../runtime.ts';
import { callBus } from '../features/calls/call-bus.ts';

const START_DELAY_MS = 10_000;

/** After the first screen has settled: wait a few seconds, then the next idle moment. */
function whenIdle(fn: () => void): () => void {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  let idleId: number | null = null;
  const t = setTimeout(() => {
    if (w.requestIdleCallback) idleId = w.requestIdleCallback(fn, { timeout: 2000 });
    else fn();
  }, START_DELAY_MS);
  return () => {
    clearTimeout(t);
    if (idleId != null) w.cancelIdleCallback?.(idleId);
  };
}

export function RealtimeChat() {
  const qc = useQueryClient();
  const { user, status } = useAuth();
  const userId = status === 'authenticated' ? (user?.id ?? null) : null;

  useEffect(() => {
    if (!userId) return;
    let stopped = false;
    let stop: (() => void) | null = null;
    const cancelIdle = whenIdle(() => {
      void (async () => {
        const [{ connectLiveKitRoom, createRealtimeChat }, { handleDesktopMessage, handleWebMessage }] = await Promise.all([
          import('./chat-realtime.ts'),
          import('./handlers.ts'),
        ]);
        if (stopped) return;
        const desktop = getRuntime().client === 'desktop';
        const chat = createRealtimeChat({
          getToken: endpoints.realtimeToken,
          connectRoom: connectLiveKitRoom,
          onMessage: (msg) => (desktop ? handleDesktopMessage(qc, msg) : handleWebMessage(qc, msg)),
          // Calls (ADR-010): ringing and call state ride on the same inbox.
          onCall: (event) => callBus.emit({ kind: 'call', event }),
          onConnected: () => callBus.emit({ kind: 'inbox-connected' }),
          log: import.meta.env.DEV ? (m, d) => console.debug(`[realtime] ${m}`, d ?? '') : undefined,
        });
        chat.start();
        stop = () => chat.stop();
      })().catch(() => {
        /* realtime is best-effort */
      });
    });
    return () => {
      stopped = true;
      cancelIdle();
      stop?.();
    };
  }, [userId, qc]);

  return null;
}
