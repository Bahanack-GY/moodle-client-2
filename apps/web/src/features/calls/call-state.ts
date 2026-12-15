/**
 * The call UI's state machine (ADR-010), framework-free and unit-tested.
 * The server is the authority (it rings, times out, logs); this reducer folds
 * the server's answers and signalling packets into what the screen shows.
 *
 *   idle ─start─► outgoing ─(accepted)──────────► active ─hangup/ended─► ended ─dismiss─► idle
 *   idle ─ring──► incoming ─accept─► accepting ─joined─► active
 *                      └─ decline / ended / answered elsewhere ─► ended
 */
import type { CallDto, CallEndReason, CallEventDto, CallJoinDto, CallMedia } from '@mc/types';

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'accepting' | 'active' | 'ended';
/** Why the call ended, from this user's point of view. */
export type EndedReason = CallEndReason | 'failed' | 'elsewhere';

export interface CallPeer {
  moodleUserId: number;
  name: string;
}

export interface CallState {
  phase: CallPhase;
  role: 'caller' | 'callee' | null;
  media: CallMedia;
  peer: CallPeer | null;
  call: CallDto | null;
  /** LiveKit room access, once we have it (caller: at once; callee: after accepting). */
  join: { url: string; token: string } | null;
  endedReason: EndedReason | null;
  /** Error code when the call could not start / be answered. */
  error: string | null;
}

export type CallAction =
  | { type: 'start'; peer: CallPeer; media: CallMedia }
  | { type: 'started'; join: CallJoinDto }
  | { type: 'failed'; code: string }
  | { type: 'event'; event: CallEventDto; me: number }
  | { type: 'current'; call: CallDto | null; me: number }
  | { type: 'accept' }
  | { type: 'joined'; join: CallJoinDto }
  | { type: 'hangup' }
  /** The other person is in the LiveKit room (covers a lost "accepted" packet). */
  | { type: 'remote-joined' }
  | { type: 'dismiss' };

export const initialCallState: CallState = { phase: 'idle', role: null, media: 'audio', peer: null, call: null, join: null, endedReason: null, error: null };

const peerOf = (call: CallDto, me: number): CallPeer =>
  call.callerMoodleUserId === me ? { moodleUserId: call.calleeMoodleUserId, name: call.calleeName } : { moodleUserId: call.callerMoodleUserId, name: call.callerName };

/** `join` is kept: it tells the UI the room had been joined (summary window), the room itself is left. */
const ended = (s: CallState, reason: EndedReason, call: CallDto | null = s.call): CallState => ({ ...s, phase: 'ended', endedReason: reason, call });

/** A call in progress (anything the user would lose by switching to another one). */
export const isBusy = (s: CallState) => s.phase !== 'idle' && s.phase !== 'ended';

export function callReducer(s: CallState, a: CallAction): CallState {
  switch (a.type) {
    case 'start':
      if (isBusy(s)) return s;
      return { ...initialCallState, phase: 'outgoing', role: 'caller', media: a.media, peer: a.peer };

    case 'started': {
      if (s.phase !== 'outgoing' || s.call) return s;
      const call = a.join.call;
      if (call.status === 'ended') return ended({ ...s, call }, call.endReason ?? 'missed', call);
      // The callee may have answered before our POST returned (fast networks).
      return { ...s, call, join: { url: a.join.url, token: a.join.token }, phase: call.status === 'active' ? 'active' : 'outgoing' };
    }

    case 'failed':
      if (s.phase === 'idle' || s.phase === 'ended') return s;
      return { ...ended(s, 'failed'), error: a.code };

    case 'accept':
      return s.phase === 'incoming' ? { ...s, phase: 'accepting' } : s;

    case 'joined':
      if (s.phase !== 'accepting' || s.call?.id !== a.join.call.id) return s;
      return { ...s, phase: 'active', call: a.join.call, join: { url: a.join.url, token: a.join.token } };

    case 'hangup': {
      if (!isBusy(s)) return s;
      const answered = s.phase === 'active' || s.phase === 'accepting';
      const reason: EndedReason = answered ? 'completed' : s.role === 'caller' ? 'cancelled' : 'declined';
      return ended(s, reason);
    }

    case 'remote-joined':
      return s.phase === 'outgoing' && s.join ? { ...s, phase: 'active' } : s;

    case 'dismiss':
      return s.phase === 'ended' ? initialCallState : s;

    case 'event': {
      const { event, me } = a;
      const c = event.call;
      if (event.type === 'ring') {
        // Rung while idle (or while an old call's summary is still showing).
        if (c.calleeMoodleUserId !== me || isBusy(s) || c.status !== 'ringing') return s;
        return { ...initialCallState, phase: 'incoming', role: 'callee', media: c.media, peer: peerOf(c, me), call: c };
      }
      if (s.call?.id !== c.id) {
        // My own outgoing call before the POST answered: adopt it from the packet.
        if (s.phase === 'outgoing' && !s.call && c.callerMoodleUserId === me && c.calleeMoodleUserId === s.peer?.moodleUserId && event.type === 'ended') {
          return ended({ ...s, call: c }, c.endReason ?? 'missed', c);
        }
        return s;
      }
      if (event.type === 'accepted') {
        if (s.role === 'caller' && s.phase === 'outgoing') return { ...s, phase: 'active', call: c };
        // Answered on my other device (phone + laptop): stop ringing here.
        if (s.role === 'callee' && s.phase === 'incoming') return ended({ ...s, call: c }, 'elsewhere', c);
        return { ...s, call: c };
      }
      // ended
      if (!isBusy(s)) return s;
      return ended(s, c.endReason ?? 'completed', c);
    }

    case 'current': {
      const { call, me } = a;
      if (call && call.status === 'ringing' && call.calleeMoodleUserId === me && s.phase === 'idle') {
        return { ...initialCallState, phase: 'incoming', role: 'callee', media: call.media, peer: peerOf(call, me), call };
      }
      // Our call is gone on the server (ended while we were disconnected).
      if (s.call && isBusy(s) && (!call || call.id !== s.call.id || call.status === 'ended')) {
        if (s.phase === 'incoming' || s.phase === 'outgoing' || s.phase === 'active') return ended(s, call?.id === s.call.id ? (call.endReason ?? 'completed') : s.phase === 'active' ? 'completed' : 'missed');
      }
      return s;
    }
  }
}

/** mm:ss or h:mm:ss */
export function formatClock(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
}
