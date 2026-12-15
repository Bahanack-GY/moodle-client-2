/**
 * Call signalling state (ADR-010), framework-free so it can be unit-tested with
 * a fake clock. One central instance holds the calls in memory: a call only
 * lasts while both people are online, and only its log line is stored.
 *
 *   ringing ──accept──► active ──hangup──► ended(completed)
 *      │ decline ─────────────────────────► ended(declined)
 *      │ caller hangs up ─────────────────► ended(cancelled)   (logged as missed)
 *      │ no answer after ringTimeoutMs ───► ended(missed)
 *      └ callee already in a call ────────► ended(busy)        (logged as missed)
 */
import type { CallDto, CallEndReason, CallEventType, CallMedia, ChatCallInfo } from '@mc/types';

export interface CallParty {
  moodleUserId: number;
  name: string;
}

export interface CallRecord {
  id: string;
  media: CallMedia;
  conversationKey: string;
  /** App user id of the caller (owner of the call log message). */
  callerUserId: string;
  caller: CallParty;
  callee: CallParty;
  createdAt: number;
  ringUntil: number;
  answeredAt: number | null;
  endedAt: number | null;
  endReason: CallEndReason | null;
}

export type CallErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT';
export class CallError extends Error {
  constructor(
    readonly code: CallErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CallError';
  }
}

export interface CallRegistryOptions {
  ringTimeoutMs: number;
  /** Every state change, for the signalling packets. */
  onEvent: (type: CallEventType, call: CallRecord) => void;
  /** Once per call, when it ends (writes the log line, closes the room). */
  onEnded: (call: CallRecord) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** How long an ended call stays readable (idempotent hangup, late accept). */
  keepEndedMs?: number;
}

export class CallRegistry {
  private readonly calls = new Map<string, CallRecord>();
  private readonly timers = new Map<string, unknown>();
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly opts: CallRegistryOptions) {
    this.now = opts.now ?? Date.now;
    this.setTimer = opts.setTimer ?? ((fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return t;
    });
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  get(id: string): CallRecord | undefined {
    this.prune();
    return this.calls.get(id);
  }

  /** The user's ringing or active call, if any (newest first). */
  current(moodleUserId: number): CallRecord | null {
    this.prune();
    let found: CallRecord | null = null;
    for (const c of this.calls.values()) {
      if (c.endedAt === null && isParty(c, moodleUserId) && (!found || c.createdAt > found.createdAt)) found = c;
    }
    return found;
  }

  /** Calls in progress (for the room watchdog). */
  active(): CallRecord[] {
    return [...this.calls.values()].filter((c) => c.endedAt === null && c.answeredAt !== null);
  }

  start(input: { id: string; media: CallMedia; conversationKey: string; callerUserId: string; caller: CallParty; callee: CallParty }): CallRecord {
    if (input.caller.moodleUserId === input.callee.moodleUserId) throw new CallError('CONFLICT', 'You cannot call yourself');
    // A caller starting a new call has left any previous one (closed tab, crash...).
    const previous = this.current(input.caller.moodleUserId);
    if (previous) this.hangup(previous.id, input.caller.moodleUserId);

    const calleeBusy = this.current(input.callee.moodleUserId) !== null;
    const now = this.now();
    const call: CallRecord = {
      ...input,
      createdAt: now,
      ringUntil: now + this.opts.ringTimeoutMs,
      answeredAt: null,
      endedAt: null,
      endReason: null,
    };
    this.calls.set(call.id, call);
    if (calleeBusy) {
      // The callee is already in another call: busy, logged as a missed call.
      this.end(call, 'busy');
      return call;
    }
    this.opts.onEvent('ring', call);
    this.timers.set(call.id, this.setTimer(() => this.end(call, 'missed'), this.opts.ringTimeoutMs));
    return call;
  }

  accept(id: string, moodleUserId: number): CallRecord {
    const call = this.party(id, moodleUserId);
    if (call.callee.moodleUserId !== moodleUserId) throw new CallError('FORBIDDEN', 'Only the person called can answer');
    if (call.answeredAt !== null && call.endedAt === null) return call; // double click / second request
    if (call.endedAt !== null) throw new CallError('CONFLICT', 'This call has ended');
    this.clear(call.id);
    call.answeredAt = this.now();
    this.opts.onEvent('accepted', call);
    return call;
  }

  decline(id: string, moodleUserId: number): CallRecord {
    const call = this.party(id, moodleUserId);
    if (call.callee.moodleUserId !== moodleUserId) throw new CallError('FORBIDDEN', 'Only the person called can decline');
    if (call.endedAt !== null) return call;
    if (call.answeredAt !== null) throw new CallError('CONFLICT', 'This call was answered: hang up instead');
    this.end(call, 'declined');
    return call;
  }

  /** Either party leaves. Idempotent. */
  hangup(id: string, moodleUserId: number): CallRecord {
    const call = this.party(id, moodleUserId);
    if (call.endedAt !== null) return call;
    if (call.answeredAt !== null) this.end(call, 'completed');
    else this.end(call, call.caller.moodleUserId === moodleUserId ? 'cancelled' : 'declined');
    return call;
  }

  /** Server-side end (watchdog: everybody left the room). */
  endById(id: string, reason: CallEndReason): void {
    const call = this.calls.get(id);
    if (call && call.endedAt === null) this.end(call, reason);
  }

  private party(id: string, moodleUserId: number): CallRecord {
    const call = this.get(id);
    // Same answer for "no such call" and "not yours": ids are not disclosed.
    if (!call || !isParty(call, moodleUserId)) throw new CallError('NOT_FOUND', 'Call not found');
    return call;
  }

  private end(call: CallRecord, reason: CallEndReason): void {
    this.clear(call.id);
    call.endedAt = this.now();
    call.endReason = reason;
    this.opts.onEvent('ended', call);
    this.opts.onEnded(call);
  }

  private clear(id: string): void {
    const t = this.timers.get(id);
    if (t !== undefined) this.clearTimer(t);
    this.timers.delete(id);
  }

  private prune(): void {
    const keep = this.opts.keepEndedMs ?? 10 * 60_000;
    const now = this.now();
    for (const [id, c] of this.calls) if (c.endedAt !== null && now - c.endedAt > keep) this.calls.delete(id);
  }
}

function isParty(c: CallRecord, moodleUserId: number): boolean {
  return c.caller.moodleUserId === moodleUserId || c.callee.moodleUserId === moodleUserId;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export function toCallDto(c: CallRecord): CallDto {
  return {
    id: c.id,
    media: c.media,
    status: c.endedAt !== null ? 'ended' : c.answeredAt !== null ? 'active' : 'ringing',
    conversationKey: c.conversationKey,
    callerMoodleUserId: c.caller.moodleUserId,
    callerName: c.caller.name,
    calleeMoodleUserId: c.callee.moodleUserId,
    calleeName: c.callee.name,
    createdAt: new Date(c.createdAt).toISOString(),
    answeredAt: iso(c.answeredAt),
    endedAt: iso(c.endedAt),
    endReason: c.endReason,
    ringUntil: new Date(c.ringUntil).toISOString(),
  };
}

/** What the conversation keeps of an ended call. */
export function callLogInfo(c: CallRecord): ChatCallInfo {
  const outcome = c.endReason === 'completed' ? 'completed' : c.endReason === 'declined' ? 'declined' : 'missed';
  const durationSec = outcome === 'completed' && c.answeredAt !== null && c.endedAt !== null ? Math.max(0, Math.round((c.endedAt - c.answeredAt) / 1000)) : null;
  return { callId: c.id, media: c.media, outcome, durationSec, callerMoodleUserId: c.caller.moodleUserId };
}

/** "4 min", "45 s", "1 h 05" */
export function formatCallDuration(sec: number): string {
  if (sec < 60) return `${sec} s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

/** Readable body for clients that don't know call lines (and for the conversation list). */
export function callLogBody(info: ChatCallInfo): string {
  const what = info.media === 'video' ? 'Appel vidéo' : 'Appel audio';
  if (info.outcome === 'completed') return `${what} · ${formatCallDuration(info.durationSec ?? 0)}`;
  return info.outcome === 'declined' ? `${what} refusé` : `${what} manqué`;
}
