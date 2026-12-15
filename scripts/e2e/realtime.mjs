// End-to-end check of realtime chat delivery over LiveKit (ADR-005), with a REAL
// LiveKit participant (@livekit/rtc-node). Prereqs: stack up (incl. livekit) +
// moodle:setup + central on :5000 with LIVEKIT_* set (see .env.example).
import assert from 'node:assert/strict';
import { Room, RoomEvent } from '@livekit/rtc-node';

const API = process.env.E2E_API ?? 'http://localhost:5000/api/v1';
let failures = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✔ ${name}`); } catch (err) { failures++; console.log(`  ✖ ${name}\n      ${String(err?.message ?? err).split('\n').join('\n      ')}`); }
}
async function call(method, p, { token, body } = {}) {
  const res = await fetch(`${API}${p}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const login = async (u, p) => (await call('POST', '/auth/login', { body: { username: u, password: p } })).body;

console.log('Realtime chat e2e (LiveKit)');
const s = {};
const rooms = [];
try {
  await step('a user gets a receive-only token for their own inbox', async () => {
    const t = await login('prof.ngono', 'Prof_Dev_2026!');
    s.teacher = t;
    const r = await call('GET', '/chat/realtime-token', { token: t.accessToken });
    assert.equal(r.status, 200);
    assert.equal(r.body.enabled, true, 'LIVEKIT_* must be configured for this test');
    assert.equal(r.body.room, `inbox:${t.user.moodleUserId}`);
    s.rt = r.body;
  });

  await step('the teacher joins the inbox as a real participant', async () => {
    const room = new Room();
    rooms.push(room);
    s.received = [];
    room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (topic === 'mc.chat') s.received.push(JSON.parse(new TextDecoder().decode(payload)));
    });
    await room.connect(s.rt.url, s.rt.token, { autoSubscribe: true, dynacast: false });
    s.room = room;
  });

  await step('a student message reaches the online teacher in realtime (before any sync)', async () => {
    const st = await login('etu.mbarga', 'Etu_Dev_2026!');
    s.student = st;
    const body = `Question en direct ${Math.random().toString(36).slice(2, 7)}`;
    const t0 = Date.now();
    const sent = await call('POST', '/chat/messages', { token: st.accessToken, body: { recipientMoodleUserId: s.teacher.user.moodleUserId, body } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    while (Date.now() - t0 < 5000 && !s.received.some((m) => m.body === body)) await new Promise((r) => setTimeout(r, 50));
    const got = s.received.find((m) => m.body === body);
    assert.ok(got, 'message not received over LiveKit within 5 s');
    assert.equal(got.id, sent.body.id);
    assert.equal(got.senderMoodleUserId, st.user.moodleUserId);
    console.log(`      delivered in ~${Date.now() - t0} ms`);
    s.body = body;
  });

  await step('the same user on two devices at once: both stay connected and both receive', async () => {
    const rt2 = (await call('GET', '/chat/realtime-token', { token: s.teacher.accessToken })).body;
    const second = new Room();
    rooms.push(second);
    s.received2 = [];
    second.on(RoomEvent.DataReceived, (payload, _p, _k, topic) => {
      if (topic === 'mc.chat') s.received2.push(JSON.parse(new TextDecoder().decode(payload)));
    });
    await second.connect(rt2.url, rt2.token, { autoSubscribe: true, dynacast: false });
    s.room2 = second;
    const body = `Deux appareils ${Math.random().toString(36).slice(2, 7)}`;
    await call('POST', '/chat/messages', { token: s.student.accessToken, body: { recipientMoodleUserId: s.teacher.user.moodleUserId, body } });
    const t0 = Date.now();
    while (Date.now() - t0 < 5000 && !(s.received.some((m) => m.body === body) && s.received2.some((m) => m.body === body))) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(s.received.some((m) => m.body === body), 'first device stopped receiving (kicked by the second?)');
    assert.ok(s.received2.some((m) => m.body === body), 'second device did not receive');
  });

  await step('clients cannot inject into an inbox: a forged packet never reaches other listeners', async () => {
    // LiveKit enforces canPublishData=false on the SERVER (the packet is dropped), so we
    // check from a second listener rather than expecting the sender's SDK to throw.
    await s.room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ id: 'forged', body: 'FORGED' })), { reliable: true, topic: 'mc.chat' }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok(!s.received2.some((m) => m.body === 'FORGED'), 'a client-published packet was delivered');
  });

  await step("a token only opens the user's own inbox", async () => {
    const r = await call('GET', '/chat/realtime-token', { token: s.student.accessToken });
    assert.equal(r.body.room, `inbox:${s.student.user.moodleUserId}`);
    assert.notEqual(r.body.room, s.rt.room);
  });

  await step('the message is also stored: an offline teacher gets it through normal sync', async () => {
    const msgs = (await call('GET', `/chat/conversations/${encodeURIComponent(`dm:${Math.min(s.student.user.moodleUserId, s.teacher.user.moodleUserId)}:${Math.max(s.student.user.moodleUserId, s.teacher.user.moodleUserId)}`)}/messages`, { token: s.teacher.accessToken })).body;
    assert.ok(msgs.some((m) => m.body === s.body));
  });
} finally {
  for (const r of rooms) await r.disconnect().catch(() => {});
}
console.log(failures ? `\n${failures} step(s) failed` : '\nAll realtime e2e steps passed');
process.exit(failures ? 1 : 0);
