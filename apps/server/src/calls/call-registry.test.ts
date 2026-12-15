import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CallError, CallRegistry, callLogBody, callLogInfo, formatCallDuration, toCallDto, type CallRecord } from './call-registry.ts';

const STUDENT = { moodleUserId: 10, name: 'Aïcha' };
const TEACHER = { moodleUserId: 20, name: 'Paul' };
const OTHER = { moodleUserId: 30, name: 'Jean' };

function setup(ringTimeoutMs = 30_000) {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 0;
  const events: string[] = [];
  const ended: CallRecord[] = [];
  const reg = new CallRegistry({
    ringTimeoutMs,
    onEvent: (type, c) => events.push(`${type}:${c.id}`),
    onEnded: (c) => ended.push(c),
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { at: now + ms, fn, id: nextId++ };
      timers.push(t);
      return t.id;
    },
    clearTimer: (h) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
  });
  const advance = (ms: number) => {
    now += ms;
    for (const t of [...timers].filter((x) => x.at <= now)) {
      timers.splice(timers.indexOf(t), 1);
      t.fn();
    }
  };
  let n = 0;
  const start = (caller = STUDENT, callee = TEACHER, media: 'audio' | 'video' = 'video') =>
    reg.start({ id: `c${++n}`, media, conversationKey: 'dm:10:20', callerUserId: `u${caller.moodleUserId}`, caller, callee });
  return { reg, events, ended, advance, start, timers };
}

describe('CallRegistry', () => {
  it('rings the callee, then connects on accept and logs a completed call on hangup', () => {
    const { reg, events, ended, advance, start } = setup();
    const call = start();
    assert.deepEqual(events, ['ring:c1']);
    assert.equal(toCallDto(call).status, 'ringing');
    assert.equal(reg.current(TEACHER.moodleUserId)?.id, 'c1');

    advance(5_000);
    reg.accept('c1', TEACHER.moodleUserId);
    assert.equal(toCallDto(call).status, 'active');
    advance(4 * 60_000);
    reg.hangup('c1', STUDENT.moodleUserId);

    assert.deepEqual(events, ['ring:c1', 'accepted:c1', 'ended:c1']);
    assert.equal(ended.length, 1);
    const info = callLogInfo(ended[0]!);
    assert.deepEqual(info, { callId: 'c1', media: 'video', outcome: 'completed', durationSec: 240, callerMoodleUserId: 10 });
    assert.equal(callLogBody(info), 'Appel vidéo · 4 min');
    assert.equal(reg.current(TEACHER.moodleUserId), null);
  });

  it('becomes a missed call when nobody answers in time', () => {
    const { reg, ended, advance, start } = setup(30_000);
    start(STUDENT, TEACHER, 'audio');
    advance(29_000);
    assert.equal(ended.length, 0);
    advance(1_000);
    assert.equal(ended[0]?.endReason, 'missed');
    assert.equal(callLogBody(callLogInfo(ended[0]!)), 'Appel audio manqué');
    // Too late to answer now.
    assert.throws(() => reg.accept('c1', TEACHER.moodleUserId), (e: unknown) => e instanceof CallError && e.code === 'CONFLICT');
  });

  it('decline ends the call as declined; the timeout no longer fires', () => {
    const { reg, ended, advance, start } = setup();
    start();
    reg.decline('c1', TEACHER.moodleUserId);
    advance(60_000);
    assert.equal(ended.length, 1);
    assert.equal(callLogInfo(ended[0]!).outcome, 'declined');
    assert.equal(callLogBody(callLogInfo(ended[0]!)), 'Appel vidéo refusé');
  });

  it('the caller hanging up before an answer is logged as missed for the callee', () => {
    const { reg, ended, start } = setup();
    start();
    reg.hangup('c1', STUDENT.moodleUserId);
    assert.equal(ended[0]?.endReason, 'cancelled');
    assert.equal(callLogInfo(ended[0]!).outcome, 'missed');
  });

  it('only the callee can accept or decline; outsiders cannot see the call', () => {
    const { reg, start } = setup();
    start();
    assert.throws(() => reg.accept('c1', STUDENT.moodleUserId), (e: unknown) => e instanceof CallError && e.code === 'FORBIDDEN');
    assert.throws(() => reg.decline('c1', STUDENT.moodleUserId), (e: unknown) => e instanceof CallError && e.code === 'FORBIDDEN');
    assert.throws(() => reg.accept('c1', OTHER.moodleUserId), (e: unknown) => e instanceof CallError && e.code === 'NOT_FOUND');
    assert.throws(() => reg.hangup('c1', OTHER.moodleUserId), (e: unknown) => e instanceof CallError && e.code === 'NOT_FOUND');
    assert.throws(() => reg.hangup('nope', STUDENT.moodleUserId), (e: unknown) => e instanceof CallError && e.code === 'NOT_FOUND');
  });

  it('hangup and accept are idempotent; ending twice writes one log line', () => {
    const { reg, ended, start } = setup();
    start();
    reg.accept('c1', TEACHER.moodleUserId);
    reg.accept('c1', TEACHER.moodleUserId);
    reg.hangup('c1', TEACHER.moodleUserId);
    reg.hangup('c1', STUDENT.moodleUserId);
    assert.equal(ended.length, 1);
  });

  it('a callee already in a call is busy: the new call ends at once (logged as missed)', () => {
    const { reg, ended, events, start } = setup();
    start(STUDENT, TEACHER);
    reg.accept('c1', TEACHER.moodleUserId);
    const second = start(OTHER, TEACHER);
    assert.equal(second.endReason, 'busy');
    assert.ok(!events.includes(`ring:${second.id}`), 'a busy callee is not rung');
    assert.equal(callLogInfo(ended[0]!).outcome, 'missed');
    assert.equal(reg.current(TEACHER.moodleUserId)?.id, 'c1', 'the first call goes on');
  });

  it("starting a new call leaves the caller's previous one", () => {
    const { reg, ended, start } = setup();
    start(STUDENT, TEACHER);
    start(STUDENT, OTHER);
    assert.equal(ended[0]?.id, 'c1');
    assert.equal(reg.current(STUDENT.moodleUserId)?.id, 'c2');
  });

  it('refuses calling yourself', () => {
    const { start } = setup();
    assert.throws(() => start(STUDENT, STUDENT), (e: unknown) => e instanceof CallError && e.code === 'CONFLICT');
  });

  it('formats durations', () => {
    assert.equal(formatCallDuration(0), '0 s');
    assert.equal(formatCallDuration(45), '45 s');
    assert.equal(formatCallDuration(61), '1 min');
    assert.equal(formatCallDuration(3900), '1 h 05');
  });
});
