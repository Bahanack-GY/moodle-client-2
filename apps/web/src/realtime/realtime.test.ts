import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_REALTIME_TOPIC, type ChatMessageDto, type RealtimeTokenDto } from '@mc/types';
import { QueryClient } from '@tanstack/react-query';
import { createRealtimeChat, decodeChatPacket, type RealtimeRoom } from './chat-realtime.ts';
import { handleDesktopMessage, handleWebMessage, upsertMessage } from './handlers.ts';
import { qk } from '../api/queries.ts';
import { tokenStore } from '../api/client.ts';
import { db } from '../mocks/db.ts';

class FakeRoom implements RealtimeRoom {
  handlers = new Map<string, Set<(...a: never[]) => void>>();
  disconnected = 0;
  on(event: string, fn: (...a: never[]) => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }
  off(event: string, fn: (...a: never[]) => void) {
    this.handlers.get(event)?.delete(fn);
    return this;
  }
  disconnect() {
    this.disconnected += 1;
  }
  emit(event: string, ...args: unknown[]) {
    for (const fn of this.handlers.get(event) ?? []) (fn as (...a: unknown[]) => void)(...args);
  }
  data(obj: unknown, topic: string = CHAT_REALTIME_TOPIC) {
    this.emit('dataReceived', new TextEncoder().encode(typeof obj === 'string' ? obj : JSON.stringify(obj)), undefined, undefined, topic);
  }
  listenerCount() {
    let n = 0;
    for (const s of this.handlers.values()) n += s.size;
    return n;
  }
}

const msg = (id: string, extra: Partial<ChatMessageDto> = {}): ChatMessageDto => ({
  id,
  conversationKey: 'dm:31:32',
  senderMoodleUserId: 32,
  recipientMoodleUserId: 31,
  body: `Bonjour ${id}`,
  sentAt: '2026-12-14T10:00:00.000Z',
  sync: 'synced',
  ...extra,
});

function setup(token: RealtimeTokenDto | (() => RealtimeTokenDto) = { enabled: true, url: 'ws://lk.test', token: 't1', room: 'inbox:31' }) {
  const rooms: FakeRoom[] = [];
  const getToken = vi.fn(async () => (typeof token === 'function' ? token() : token));
  const connectRoom = vi.fn(async () => {
    const r = new FakeRoom();
    rooms.push(r);
    return r;
  });
  const onMessage = vi.fn();
  const chat = createRealtimeChat({ getToken, connectRoom, onMessage, random: () => 0.5, minDelayMs: 1000, maxDelayMs: 30_000, disabledRecheckMs: 300_000 });
  return { chat, rooms, getToken, connectRoom, onMessage };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('decodeChatPacket', () => {
  it('accepts only a well-formed ChatMessageDto on the chat topic', () => {
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    expect(decodeChatPacket(enc(msg('a')), CHAT_REALTIME_TOPIC)?.id).toBe('a');
    expect(decodeChatPacket(enc(msg('a')), 'other')).toBeNull();
    expect(decodeChatPacket(enc(msg('a')), undefined)).toBeNull();
    expect(decodeChatPacket(new TextEncoder().encode('{nope'), CHAT_REALTIME_TOPIC)).toBeNull();
    expect(decodeChatPacket(enc({ id: 'x', body: 'no key' }), CHAT_REALTIME_TOPIC)).toBeNull();
    const { sync: _s, ...noSync } = msg('b');
    expect(decodeChatPacket(enc(noSync), CHAT_REALTIME_TOPIC)?.sync).toBe('synced');
  });
});

describe('createRealtimeChat', () => {
  it('realtime disabled → never connects, re-checks much later', async () => {
    vi.useFakeTimers();
    const { chat, connectRoom, getToken } = setup({ enabled: false });
    chat.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(connectRoom).not.toHaveBeenCalled();
    expect(chat.state).toBe('disabled');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getToken).toHaveBeenCalledTimes(1); // no retry storm
    await vi.advanceTimersByTimeAsync(240_000);
    expect(getToken).toHaveBeenCalledTimes(2);
    chat.stop();
  });

  it('connects with url + token; delivers chat packets once; ignores other topics and bad JSON', async () => {
    const { chat, rooms, connectRoom, onMessage } = setup();
    chat.start();
    await vi.waitFor(() => expect(chat.state).toBe('connected'));
    expect(connectRoom).toHaveBeenCalledWith('ws://lk.test', 't1');
    const room = rooms[0]!;
    room.data(msg('m1'));
    room.data(msg('m1')); // duplicate
    room.data(msg('m2'), 'mc.other');
    room.data('{"broken"');
    room.data({ hello: 'world' });
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage.mock.calls[0]![0]).toMatchObject({ id: 'm1', body: 'Bonjour m1' });
    chat.stop();
  });

  it('a throwing onMessage never escapes', async () => {
    const { chat, rooms, onMessage } = setup();
    onMessage.mockImplementation(() => {
      throw new Error('boom');
    });
    chat.start();
    await vi.waitFor(() => expect(chat.state).toBe('connected'));
    expect(() => rooms[0]!.data(msg('x'))).not.toThrow();
    chat.stop();
  });

  it('unexpected disconnect → reconnects with a FRESH token after backoff', async () => {
    vi.useFakeTimers();
    let n = 0;
    const { chat, rooms, getToken, connectRoom } = setup(() => ({ enabled: true, url: 'ws://lk.test', token: `t${++n}` }));
    chat.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(chat.state).toBe('connected');
    rooms[0]!.emit('disconnected', 'SERVER_SHUTDOWN');
    expect(chat.state).toBe('waiting');
    expect(rooms[0]!.listenerCount()).toBe(0); // old room detached
    await vi.advanceTimersByTimeAsync(400);
    expect(connectRoom).toHaveBeenCalledTimes(1); // backoff not elapsed (1000 ms, equal jitter → 750)
    await vi.advanceTimersByTimeAsync(400);
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(connectRoom).toHaveBeenLastCalledWith('ws://lk.test', 't2');
    expect(chat.state).toBe('connected');
    chat.stop();
  });

  it('failed connects back off exponentially (capped)', async () => {
    vi.useFakeTimers();
    const getToken = vi.fn(async () => ({ enabled: true, url: 'ws://lk.test', token: 't' }));
    const connectRoom = vi.fn(async (): Promise<RealtimeRoom> => {
      throw new Error('ws refused');
    });
    const chat = createRealtimeChat({ getToken, connectRoom, onMessage: () => {}, random: () => 1, minDelayMs: 1000, maxDelayMs: 4000 });
    chat.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(connectRoom).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000); // 1 s
    expect(connectRoom).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000); // 2 s
    expect(connectRoom).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(4000); // 4 s (cap)
    expect(connectRoom).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(4000); // still 4 s
    expect(connectRoom).toHaveBeenCalledTimes(5);
    chat.stop();
  });

  it('stop() disconnects and prevents any reconnect; token errors never throw', async () => {
    vi.useFakeTimers();
    const { chat, rooms, connectRoom } = setup();
    chat.start();
    await vi.advanceTimersByTimeAsync(0);
    chat.stop();
    expect(rooms[0]!.disconnected).toBe(1);
    rooms[0]!.emit('disconnected');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connectRoom).toHaveBeenCalledTimes(1);
    expect(chat.state).toBe('stopped');

    const failing = createRealtimeChat({
      getToken: async () => {
        throw new Error('offline');
      },
      connectRoom,
      onMessage: () => {},
    });
    expect(() => failing.start()).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    expect(failing.state).toBe('waiting');
    failing.stop();
  });

  it('stop() during a pending connect drops the late room', async () => {
    let resolveRoom: (r: RealtimeRoom) => void = () => {};
    const late = new FakeRoom();
    const chat = createRealtimeChat({
      getToken: async () => ({ enabled: true, url: 'ws://lk.test', token: 't' }),
      connectRoom: () => new Promise<RealtimeRoom>((r) => (resolveRoom = r)),
      onMessage: () => {},
    });
    chat.start();
    await vi.waitFor(() => expect(chat.state).toBe('connecting'));
    await new Promise((r) => setTimeout(r, 0));
    chat.stop();
    resolveRoom(late);
    await new Promise((r) => setTimeout(r, 0));
    expect(late.disconnected).toBe(1);
    expect(late.listenerCount()).toBe(0);
  });
});

describe('message handlers', () => {
  it('web: upserts into the open thread (ordered, deduped) and refreshes conversations', async () => {
    const qc = new QueryClient();
    const key = qk.messages('dm:31:32');
    qc.setQueryData<ChatMessageDto[]>(key, [msg('old', { sentAt: '2026-12-14T09:00:00.000Z' }), msg('late', { sentAt: '2026-12-14T11:00:00.000Z' })]);
    qc.setQueryData(qk.conversations, []);
    await handleWebMessage(qc, msg('new'));
    await handleWebMessage(qc, msg('new', { body: 'édité' }));
    const list = qc.getQueryData<ChatMessageDto[]>(key)!;
    expect(list.map((m) => m.id)).toEqual(['old', 'new', 'late']);
    expect(list[1]!.body).toBe('édité');
    expect(qc.getQueryState(qk.conversations)?.isInvalidated).toBe(true);
    // A thread that was never opened is left alone (it fetches on open).
    upsertMessage(qc, msg('z', { conversationKey: 'dm:31:99' }));
    expect(qc.getQueryData(qk.messages('dm:31:99'))).toBeUndefined();
  });

  it('desktop: hands the message to the local backend (POST /chat/inbound), then refetches', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    tokenStore.set('mock.u-mbarga', false);
    const qc = new QueryClient();
    qc.setQueryData(qk.messages('dm:31:32'), []);
    qc.setQueryData(qk.conversations, []);
    const before = db.messages.length;
    await handleDesktopMessage(qc, msg('rt-1', { body: 'Reçu en temps réel' }));
    expect(db.messages.length).toBe(before + 1);
    expect(db.messages.find((m) => m.id === 'rt-1')).toMatchObject({ body: 'Reçu en temps réel', sync: 'synced' });
    expect(qc.getQueryState(qk.messages('dm:31:32'))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(qk.conversations)?.isInvalidated).toBe(true);
    // Idempotent: the same message again is not stored twice.
    await handleDesktopMessage(qc, msg('rt-1'));
    expect(db.messages.length).toBe(before + 1);
  });

  it('desktop: if the local backend refuses, the message is still shown', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    // no token → 401 from the mock
    const qc = new QueryClient();
    qc.setQueryData<ChatMessageDto[]>(qk.messages('dm:31:32'), []);
    await handleDesktopMessage(qc, msg('rt-2'));
    expect(qc.getQueryData<ChatMessageDto[]>(qk.messages('dm:31:32'))?.map((m) => m.id)).toEqual(['rt-2']);
  });

  it('mock token endpoint reports realtime disabled (UI falls back to sync)', async () => {
    tokenStore.set('mock.u-mbarga', false);
    const { endpoints } = await import('../api/endpoints.ts');
    await expect(endpoints.realtimeToken()).resolves.toEqual({ enabled: false });
  });
});
