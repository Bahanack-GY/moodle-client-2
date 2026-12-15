/**
 * Realtime chat delivery (ADR-005), framework-free so it can be tested with a
 * fake room.
 *
 * The central server hands out a receive-only LiveKit token for the user's
 * personal inbox room; each new message arrives as a data packet on topic
 * CHAT_REALTIME_TOPIC whose payload is a JSON ChatMessageDto. Messages are
 * always ALSO delivered by normal sync/polling, so everything here is
 * best-effort: it never throws to the caller and never blocks the UI.
 */
import { CALL_REALTIME_TOPIC, CHAT_REALTIME_TOPIC, type CallEventDto, type ChatMessageDto, type RealtimeTokenDto } from '@mc/types';

/** The tiny part of a LiveKit Room we use (lets tests inject a fake). */
export interface RealtimeRoom {
  on(event: 'dataReceived', fn: (payload: Uint8Array, participant?: unknown, kind?: unknown, topic?: string) => void): unknown;
  on(event: 'disconnected', fn: (reason?: unknown) => void): unknown;
  off(event: string, fn: (...args: never[]) => void): unknown;
  disconnect(): Promise<void> | void;
}

export interface RealtimeChatOptions {
  getToken: () => Promise<RealtimeTokenDto>;
  /** Connect to `url` with `token`; resolves once joined. */
  connectRoom: (url: string, token: string) => Promise<RealtimeRoom>;
  onMessage: (msg: ChatMessageDto) => void | Promise<void>;
  /** Call signalling (ADR-010): packets on CALL_REALTIME_TOPIC in the same inbox. */
  onCall?: (event: CallEventDto) => void;
  /** Joined the inbox (first time or after a reconnect): anything sent meanwhile was missed. */
  onConnected?: () => void;
  log?: (msg: string, detail?: unknown) => void;
  /** Backoff after an unexpected disconnect / failed connect. */
  minDelayMs?: number;
  maxDelayMs?: number;
  /** When the server says realtime is disabled, look again after this long. */
  disabledRecheckMs?: number;
  /** For tests: jitter source (0..1). */
  random?: () => number;
}

export interface RealtimeChat {
  start(): void;
  stop(): void;
  readonly state: 'idle' | 'connecting' | 'connected' | 'waiting' | 'disabled' | 'stopped';
}

/** Is this a well-formed ChatMessageDto? (payloads come from the network) */
export function isChatMessage(v: unknown): v is ChatMessageDto {
  if (!v || typeof v !== 'object') return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.id === 'string' &&
    typeof m.conversationKey === 'string' &&
    typeof m.senderMoodleUserId === 'number' &&
    typeof m.recipientMoodleUserId === 'number' &&
    typeof m.body === 'string' &&
    typeof m.sentAt === 'string'
  );
}

/** Decode one data packet; null if it isn't a chat message on our topic. */
export function decodeChatPacket(payload: Uint8Array, topic: string | undefined): ChatMessageDto | null {
  if (topic !== CHAT_REALTIME_TOPIC) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
    if (!isChatMessage(parsed)) return null;
    // `sync` is how the UI shows "envoyé"; a message delivered by the server is synced.
    return { ...parsed, sync: parsed.sync ?? 'synced' };
  } catch {
    return null;
  }
}

/** Decode one call signalling packet (ADR-010); null if it isn't one. */
export function decodeCallPacket(payload: Uint8Array, topic: string | undefined): CallEventDto | null {
  if (topic !== CALL_REALTIME_TOPIC) return null;
  try {
    const v = JSON.parse(new TextDecoder().decode(payload)) as Partial<CallEventDto> | null;
    const c = v?.call as Record<string, unknown> | undefined;
    if (!v || !['ring', 'accepted', 'ended'].includes(String(v.type)) || !c) return null;
    if (typeof c.id !== 'string' || typeof c.callerMoodleUserId !== 'number' || typeof c.calleeMoodleUserId !== 'number' || typeof c.conversationKey !== 'string') return null;
    return v as CallEventDto;
  } catch {
    return null;
  }
}

const MAX_SEEN = 500;

export function createRealtimeChat(opts: RealtimeChatOptions): RealtimeChat {
  const minDelay = opts.minDelayMs ?? 1000;
  const maxDelay = opts.maxDelayMs ?? 30_000;
  const recheck = opts.disabledRecheckMs ?? 5 * 60_000;
  const random = opts.random ?? Math.random;
  const log = opts.log ?? (() => {});

  let state: RealtimeChat['state'] = 'idle';
  let stopped = false;
  let room: RealtimeRoom | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  /** Bumps on every (re)connect so late callbacks from an old room are ignored. */
  let generation = 0;
  const seen = new Set<string>();

  const remember = (id: string) => {
    seen.add(id);
    if (seen.size > MAX_SEEN) {
      const first = seen.values().next().value;
      if (first !== undefined) seen.delete(first);
    }
  };

  const schedule = (ms: number, next: RealtimeChat['state']) => {
    if (stopped) return;
    state = next;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, ms);
  };

  const backoff = () => {
    // Exponential with "equal jitter": half fixed, half random.
    const exp = Math.min(maxDelay, minDelay * 2 ** attempt);
    attempt += 1;
    return Math.round(exp / 2 + (exp / 2) * random());
  };

  const detach = () => {
    const r = room;
    room = null;
    if (!r) return;
    try {
      r.off('dataReceived', onData as never);
      r.off('disconnected', onDisconnected as never);
    } catch {
      /* ignore */
    }
    try {
      void Promise.resolve(r.disconnect()).catch(() => {});
    } catch {
      /* ignore */
    }
  };

  function onData(payload: Uint8Array, _participant?: unknown, _kind?: unknown, topic?: string) {
    if (topic === CALL_REALTIME_TOPIC) {
      const event = decodeCallPacket(payload, topic);
      if (event && opts.onCall) {
        try {
          opts.onCall(event);
        } catch (e) {
          log('onCall failed', e);
        }
      }
      return;
    }
    const msg = decodeChatPacket(payload, topic);
    if (!msg || seen.has(msg.id)) return;
    remember(msg.id);
    try {
      void Promise.resolve(opts.onMessage(msg)).catch((e: unknown) => log('onMessage failed', e));
    } catch (e) {
      log('onMessage failed', e);
    }
  }

  function onDisconnected(reason?: unknown) {
    if (stopped) return;
    log('disconnected', reason);
    detach();
    // Reconnect with a FRESH token (the old one may have expired).
    schedule(backoff(), 'waiting');
  }

  async function connect() {
    if (stopped) return;
    const gen = ++generation;
    state = 'connecting';
    let tok: RealtimeTokenDto;
    try {
      tok = await opts.getToken();
    } catch (e) {
      if (stopped || gen !== generation) return;
      log('token request failed', e);
      schedule(backoff(), 'waiting');
      return;
    }
    if (stopped || gen !== generation) return;
    if (!tok.enabled || !tok.url || !tok.token) {
      // Realtime off on this server: no retry storm, look again later.
      attempt = 0;
      schedule(recheck, 'disabled');
      return;
    }
    let r: RealtimeRoom;
    try {
      r = await opts.connectRoom(tok.url, tok.token);
    } catch (e) {
      if (stopped || gen !== generation) return;
      log('connect failed', e);
      schedule(backoff(), 'waiting');
      return;
    }
    if (stopped || gen !== generation) {
      try {
        void Promise.resolve(r.disconnect()).catch(() => {});
      } catch {
        /* ignore */
      }
      return;
    }
    room = r;
    r.on('dataReceived', onData);
    r.on('disconnected', onDisconnected);
    attempt = 0;
    state = 'connected';
    try {
      opts.onConnected?.();
    } catch (e) {
      log('onConnected failed', e);
    }
  }

  return {
    get state() {
      return state;
    },
    start() {
      if (stopped || state !== 'idle') return;
      void connect();
    },
    stop() {
      stopped = true;
      state = 'stopped';
      generation += 1;
      if (timer) clearTimeout(timer);
      timer = null;
      detach();
    },
  };
}

/** Real LiveKit connection, loaded on demand (code-split; not fetched when disabled). */
export async function connectLiveKitRoom(url: string, token: string): Promise<RealtimeRoom> {
  const { Room } = await import('livekit-client');
  // Receive-only data: no Web Audio mixing (avoids creating an AudioContext before a user gesture).
  const room = new Room({ adaptiveStream: false, dynacast: false, webAudioMix: false });
  // Receive-only data: never subscribe to media tracks.
  await room.connect(url, token, { autoSubscribe: false });
  return room as unknown as RealtimeRoom;
}
