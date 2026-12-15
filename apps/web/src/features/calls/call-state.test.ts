import { describe, expect, it, vi } from 'vitest';
import { CALL_REALTIME_TOPIC, type CallDto, type CallEventDto } from '@mc/types';
import { callReducer, formatClock, initialCallState, type CallAction, type CallState } from './call-state.ts';
import { createRealtimeChat, decodeCallPacket, type RealtimeRoom } from '../../realtime/chat-realtime.ts';

const ME = 31;
const PEER = { moodleUserId: 12, name: 'Paul Ngono' };

const call = (extra: Partial<CallDto> = {}): CallDto => ({
  id: 'c1',
  media: 'video',
  status: 'ringing',
  conversationKey: 'dm:12:31',
  callerMoodleUserId: ME,
  callerName: 'Aïcha Mbarga',
  calleeMoodleUserId: 12,
  calleeName: 'Paul Ngono',
  createdAt: '2026-12-14T10:00:00.000Z',
  answeredAt: null,
  endedAt: null,
  endReason: null,
  ringUntil: '2026-12-14T10:00:30.000Z',
  ...extra,
});
const incoming = (extra: Partial<CallDto> = {}) => call({ callerMoodleUserId: 12, callerName: 'Paul Ngono', calleeMoodleUserId: ME, calleeName: 'Aïcha Mbarga', ...extra });
const ev = (type: CallEventDto['type'], c: CallDto): CallAction => ({ type: 'event', event: { type, call: c }, me: ME });
const join = (c: CallDto) => ({ call: c, url: 'ws://lk.test', token: 'tok', room: `call:${c.id}` });
const run = (...actions: CallAction[]): CallState => actions.reduce(callReducer, initialCallState);

describe('call state (outgoing)', () => {
  it('start → ringing → accepted → active → hang up = completed', () => {
    let s = run({ type: 'start', peer: PEER, media: 'video' });
    expect(s).toMatchObject({ phase: 'outgoing', role: 'caller', media: 'video', join: null });
    s = callReducer(s, { type: 'started', join: join(call()) });
    expect(s).toMatchObject({ phase: 'outgoing', join: { url: 'ws://lk.test', token: 'tok' } });
    s = callReducer(s, ev('accepted', call({ status: 'active', answeredAt: '2026-12-14T10:00:05.000Z' })));
    expect(s.phase).toBe('active');
    s = callReducer(s, { type: 'hangup' });
    expect(s).toMatchObject({ phase: 'ended', endedReason: 'completed' });
    expect(callReducer(s, { type: 'dismiss' })).toEqual(initialCallState);
  });

  it('no answer: the server says missed', () => {
    const s = run({ type: 'start', peer: PEER, media: 'audio' }, { type: 'started', join: join(call({ media: 'audio' })) }, ev('ended', call({ status: 'ended', endReason: 'missed' })));
    expect(s).toMatchObject({ phase: 'ended', endedReason: 'missed', role: 'caller' });
  });

  it('declined and busy', () => {
    expect(run({ type: 'start', peer: PEER, media: 'video' }, { type: 'started', join: join(call()) }, ev('ended', call({ status: 'ended', endReason: 'declined' }))).endedReason).toBe('declined');
    // Busy: the POST itself answers with an ended call.
    expect(run({ type: 'start', peer: PEER, media: 'video' }, { type: 'started', join: join(call({ status: 'ended', endReason: 'busy' })) })).toMatchObject({ phase: 'ended', endedReason: 'busy' });
  });

  it('cancelling before an answer; a failed start', () => {
    expect(run({ type: 'start', peer: PEER, media: 'video' }, { type: 'started', join: join(call()) }, { type: 'hangup' }).endedReason).toBe('cancelled');
    expect(run({ type: 'start', peer: PEER, media: 'video' }, { type: 'failed', code: 'CALLS_UNAVAILABLE' })).toMatchObject({ phase: 'ended', endedReason: 'failed', error: 'CALLS_UNAVAILABLE' });
  });

  it('the callee in the room counts as answered (lost "accepted" packet)', () => {
    const s = run({ type: 'start', peer: PEER, media: 'video' }, { type: 'started', join: join(call()) }, { type: 'remote-joined' });
    expect(s.phase).toBe('active');
  });

  it('one call at a time: a second start is ignored', () => {
    const s = run({ type: 'start', peer: PEER, media: 'video' }, { type: 'start', peer: { moodleUserId: 99, name: 'X' }, media: 'audio' });
    expect(s.peer).toEqual(PEER);
  });
});

describe('call state (incoming)', () => {
  it('ring → accept → joined → active; the other side hangs up', () => {
    let s = run(ev('ring', incoming()));
    expect(s).toMatchObject({ phase: 'incoming', role: 'callee', peer: PEER, media: 'video' });
    s = callReducer(s, { type: 'accept' });
    expect(s.phase).toBe('accepting');
    // The broadcast "accepted" packet reaches this device too: it is the one that accepted, keep going.
    s = callReducer(s, ev('accepted', incoming({ status: 'active' })));
    expect(s.phase).toBe('accepting');
    s = callReducer(s, { type: 'joined', join: join(incoming({ status: 'active' })) });
    expect(s).toMatchObject({ phase: 'active', join: { token: 'tok' } });
    s = callReducer(s, ev('ended', incoming({ status: 'ended', endReason: 'completed' })));
    expect(s).toMatchObject({ phase: 'ended', endedReason: 'completed' });
  });

  it('answered on another device stops the ringing here', () => {
    const s = run(ev('ring', incoming()), ev('accepted', incoming({ status: 'active' })));
    expect(s).toMatchObject({ phase: 'ended', endedReason: 'elsewhere' });
  });

  it('declining; the caller giving up', () => {
    expect(run(ev('ring', incoming()), { type: 'hangup' }).endedReason).toBe('declined');
    expect(run(ev('ring', incoming()), ev('ended', incoming({ status: 'ended', endReason: 'cancelled' }))).endedReason).toBe('cancelled');
  });

  it('ignores rings for someone else, or while already in a call', () => {
    expect(run(ev('ring', call())).phase).toBe('idle'); // I am the caller of that one
    const busy = run({ type: 'start', peer: PEER, media: 'video' }, { type: 'started', join: join(call()) });
    expect(callReducer(busy, ev('ring', incoming({ id: 'c2' })))).toBe(busy);
  });

  it('packets of other calls do not touch the current one', () => {
    const s = run(ev('ring', incoming()));
    expect(callReducer(s, ev('ended', incoming({ id: 'other', status: 'ended', endReason: 'missed' })))).toBe(s);
  });

  it('catch-up on (re)connect: a call still ringing shows; a vanished one ends', () => {
    expect(callReducer(initialCallState, { type: 'current', call: incoming(), me: ME }).phase).toBe('incoming');
    const ringing = run(ev('ring', incoming()));
    expect(callReducer(ringing, { type: 'current', call: null, me: ME })).toMatchObject({ phase: 'ended', endedReason: 'missed' });
  });
});

describe('call signalling packets', () => {
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  it('decodes valid packets on the call topic only', () => {
    const packet = { type: 'ring', call: incoming() };
    expect(decodeCallPacket(enc(packet), CALL_REALTIME_TOPIC)).toEqual(packet);
    expect(decodeCallPacket(enc(packet), 'mc.chat')).toBeNull();
    expect(decodeCallPacket(enc({ type: 'boom', call: incoming() }), CALL_REALTIME_TOPIC)).toBeNull();
    expect(decodeCallPacket(enc({ type: 'ring', call: { id: 1 } }), CALL_REALTIME_TOPIC)).toBeNull();
    expect(decodeCallPacket(new TextEncoder().encode('{nope'), CALL_REALTIME_TOPIC)).toBeNull();
  });

  it('the inbox hands call packets to onCall (not to onMessage) and reports each connection', async () => {
    const handlers = new Map<string, (...a: unknown[]) => void>();
    const room: RealtimeRoom = {
      on: (e: string, fn: (...a: never[]) => void) => handlers.set(e, fn as (...a: unknown[]) => void),
      off: () => undefined,
      disconnect: () => undefined,
    } as unknown as RealtimeRoom;
    const onCall = vi.fn();
    const onMessage = vi.fn();
    const onConnected = vi.fn();
    const chat = createRealtimeChat({
      getToken: async () => ({ enabled: true, url: 'ws://lk', token: 't' }),
      connectRoom: async () => room,
      onMessage,
      onCall,
      onConnected,
    });
    chat.start();
    await vi.waitFor(() => expect(chat.state).toBe('connected'));
    expect(onConnected).toHaveBeenCalledTimes(1);
    handlers.get('dataReceived')!(enc({ type: 'ring', call: incoming() }), undefined, undefined, CALL_REALTIME_TOPIC);
    expect(onCall).toHaveBeenCalledWith({ type: 'ring', call: incoming() });
    expect(onMessage).not.toHaveBeenCalled();
    chat.stop();
  });
});

describe('formatClock', () => {
  it('mm:ss, then h:mm:ss', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(65)).toBe('01:05');
    expect(formatClock(3725)).toBe('1:02:05');
  });
});
