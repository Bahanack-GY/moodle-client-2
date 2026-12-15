// End-to-end check of 1:1 calls and conversation files (ADR-010) against a real
// central + LiveKit, with REAL LiveKit participants (@livekit/rtc-node) standing
// in for the two apps. Prereqs: stack up (incl. livekit) + moodle:setup + central
// with LIVEKIT_* set. E2E_API overrides the central URL (default :5000).
// The ring timeout step waits for the server's own timeout (CALL_RING_TIMEOUT_SEC,
// 30 s by default).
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
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, headers: res.headers };
}
const login = async (u, p) => {
  const r = await call('POST', '/auth/login', { body: { username: u, password: p } });
  assert.equal(r.status, 200, `login ${u}: ${JSON.stringify(r.body)}`);
  return r.body;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 6000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await sleep(60);
  }
}
const jwtClaims = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
const dm = (a, b) => `dm:${Math.min(a, b)}:${Math.max(a, b)}`;

/** A user's inbox, joined as a real LiveKit participant: collects call events and chat packets. */
async function openInbox(session) {
  const rt = (await call('GET', '/chat/realtime-token', { token: session.accessToken })).body;
  assert.equal(rt.enabled, true, 'LIVEKIT_* must be configured for this test');
  const room = new Room();
  const inbox = { room, calls: [], chat: [] };
  room.on(RoomEvent.DataReceived, (payload, _p, _k, topic) => {
    const data = JSON.parse(new TextDecoder().decode(payload));
    if (topic === 'mc.call') inbox.calls.push(data);
    if (topic === 'mc.chat') inbox.chat.push(data);
  });
  await room.connect(rt.url, rt.token, { autoSubscribe: true, dynacast: false });
  return inbox;
}
const eventFor = (inbox, type, id) => until(`"${type}" event for ${id}`, () => inbox.calls.find((e) => e.type === type && e.call.id === id));
async function callLine(session, key, callId) {
  return until(`the call line of ${callId}`, async () => {
    const msgs = (await call('GET', `/chat/conversations/${encodeURIComponent(key)}/messages`, { token: session.accessToken })).body;
    return Array.isArray(msgs) && msgs.find((m) => m.kind === 'call' && m.call?.callId === callId);
  });
}
async function upload(session, recipient, blob, filename) {
  const fd = new FormData();
  fd.append('recipientMoodleUserId', String(recipient));
  fd.append('file', blob, filename);
  const res = await fetch(`${API}/chat/files`, { method: 'POST', headers: { Authorization: `Bearer ${session.accessToken}` }, body: fd });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

console.log('Calls + conversation files e2e (LiveKit)');
const s = {};
const rooms = [];
try {
  await step('sign in the student, the teacher and a second student; both parties listen on their inbox', async () => {
    s.student = await login('etu.mbarga', 'Etu_Dev_2026!');
    s.teacher = await login('prof.ngono', 'Prof_Dev_2026!');
    s.other = await login('etu.fotso', 'Etu_Dev_2026!');
    s.sid = s.student.user.moodleUserId;
    s.tid = s.teacher.user.moodleUserId;
    s.key = dm(s.sid, s.tid);
    s.studentInbox = await openInbox(s.student);
    s.teacherInbox = await openInbox(s.teacher);
    rooms.push(s.studentInbox.room, s.teacherInbox.room);
    // A leftover call from an earlier run would make the teacher "busy".
    for (const who of [s.student, s.teacher, s.other]) {
      const cur = (await call('GET', '/calls/current', { token: who.accessToken })).body;
      if (cur?.call) await call('POST', `/calls/${cur.call.id}/hangup`, { token: who.accessToken });
    }
  });

  await step('starting a video call issues a LiveKit token for the call room only', async () => {
    const r = await call('POST', '/calls', { token: s.student.accessToken, body: { calleeMoodleUserId: s.tid, media: 'video' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const { call: c, room, token, url } = r.body;
    assert.equal(c.status, 'ringing');
    assert.equal(c.media, 'video');
    assert.equal(c.conversationKey, s.key);
    assert.equal(c.callerMoodleUserId, s.sid);
    assert.equal(c.calleeMoodleUserId, s.tid);
    assert.ok(c.ringUntil, 'ringUntil is set');
    assert.equal(room, `call:${c.id}`);
    assert.match(url, /^wss?:\/\//);
    const claims = jwtClaims(token);
    assert.equal(claims.video.room, room);
    assert.equal(claims.video.roomJoin, true);
    assert.equal(claims.video.canPublish, true);
    assert.equal(claims.video.canPublishData, true);
    assert.ok(claims.video.roomCreate !== true && claims.video.roomAdmin !== true, 'no admin grants');
    assert.ok(String(claims.sub).startsWith(`u${s.sid}:`), `identity ${claims.sub}`);
    assert.ok(claims.exp - claims.nbf <= 4 * 3600 + 5, 'token lives at most 4 h');
    s.video = r.body;
  });

  await step('the callee is rung in realtime; /calls/current shows the ringing call', async () => {
    const t0 = Date.now();
    const ev = await eventFor(s.teacherInbox, 'ring', s.video.call.id);
    console.log(`      ring delivered in ~${Date.now() - t0} ms`);
    assert.equal(ev.call.callerName.length > 0, true);
    await eventFor(s.studentInbox, 'ring', s.video.call.id);
    const cur = (await call('GET', '/calls/current', { token: s.teacher.accessToken })).body;
    assert.equal(cur.call?.id, s.video.call.id);
    assert.equal(cur.call?.status, 'ringing');
  });

  await step('outsiders cannot touch the call; a busy callee is reported as busy', async () => {
    // Outsiders get the same 404 as a wrong id; the caller cannot answer their own call.
    assert.equal((await call('POST', `/calls/${s.video.call.id}/accept`, { token: s.other.accessToken })).status, 404);
    assert.equal((await call('POST', `/calls/${s.video.call.id}/accept`, { token: s.student.accessToken })).status, 403);
    assert.equal((await call('POST', `/calls/${s.video.call.id}/hangup`, { token: s.other.accessToken })).status, 404);
    assert.equal((await call('POST', '/calls/not-a-uuid/accept', { token: s.teacher.accessToken })).status, 400);
    const busy = await call('POST', '/calls', { token: s.other.accessToken, body: { calleeMoodleUserId: s.tid, media: 'audio' } });
    assert.equal(busy.status, 201, JSON.stringify(busy.body));
    assert.equal(busy.body.call.status, 'ended');
    assert.equal(busy.body.call.endReason, 'busy');
    const still = (await call('GET', '/calls/current', { token: s.teacher.accessToken })).body;
    assert.equal(still.call?.id, s.video.call.id, 'the busy attempt did not replace the ringing call');
  });

  await step('the callee accepts: both get "accepted" and meet in the LiveKit room', async () => {
    const r = await call('POST', `/calls/${s.video.call.id}/accept`, { token: s.teacher.accessToken });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.call.status, 'active');
    assert.equal(r.body.room, s.video.room);
    assert.equal(jwtClaims(r.body.token).video.room, s.video.room);
    await eventFor(s.studentInbox, 'accepted', s.video.call.id);
    await eventFor(s.teacherInbox, 'accepted', s.video.call.id);
    const a = new Room();
    const b = new Room();
    rooms.push(a, b);
    await a.connect(s.video.url, s.video.token, { autoSubscribe: true, dynacast: false });
    await b.connect(r.body.url, r.body.token, { autoSubscribe: true, dynacast: false });
    await until('both participants to see each other', () => a.remoteParticipants.size === 1 && b.remoteParticipants.size === 1);
    const got = [];
    b.on(RoomEvent.DataReceived, (payload) => got.push(new TextDecoder().decode(payload)));
    await a.localParticipant.publishData(new TextEncoder().encode('bonjour'), { reliable: true });
    await until('in-call data between the two', () => got.includes('bonjour'));
    s.callRooms = [a, b];
    await sleep(1200);
  });

  await step('hang up: the call ends as completed and leaves "Appel vidéo · …" in the conversation', async () => {
    const r = await call('POST', `/calls/${s.video.call.id}/hangup`, { token: s.student.accessToken });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.status, 'ended');
    assert.equal(r.body.endReason, 'completed');
    assert.ok(r.body.answeredAt && r.body.endedAt);
    const again = await call('POST', `/calls/${s.video.call.id}/hangup`, { token: s.teacher.accessToken });
    assert.equal(again.status, 200, 'hanging up twice is harmless');
    assert.equal((await eventFor(s.teacherInbox, 'ended', s.video.call.id)).call.endReason, 'completed');
    const line = await callLine(s.teacher, s.key, s.video.call.id);
    assert.equal(line.call.outcome, 'completed');
    assert.equal(line.call.media, 'video');
    assert.ok(line.call.durationSec >= 1, `duration ${line.call.durationSec}`);
    assert.match(line.body, /^Appel vidéo · /);
    assert.equal(line.senderMoodleUserId, s.sid);
    await until('the call line pushed over the inbox', () => s.teacherInbox.chat.find((m) => m.kind === 'call' && m.call?.callId === s.video.call.id));
    await until('the server to close the call room', () => s.callRooms.every((x) => !x.isConnected), 8000);
    assert.equal((await call('GET', '/calls/current', { token: s.teacher.accessToken })).body.call, null);
  });

  await step('the callee declines an audio call: "Appel audio refusé"', async () => {
    const r = await call('POST', '/calls', { token: s.student.accessToken, body: { calleeMoodleUserId: s.tid, media: 'audio' } });
    assert.equal(r.status, 201);
    await eventFor(s.teacherInbox, 'ring', r.body.call.id);
    const d = await call('POST', `/calls/${r.body.call.id}/decline`, { token: s.teacher.accessToken });
    assert.equal(d.status, 200);
    assert.equal(d.body.endReason, 'declined');
    assert.equal((await eventFor(s.studentInbox, 'ended', r.body.call.id)).call.endReason, 'declined');
    const line = await callLine(s.student, s.key, r.body.call.id);
    assert.equal(line.call.outcome, 'declined');
    assert.equal(line.body, 'Appel audio refusé');
  });

  await step('the caller gives up before an answer: a missed call for the callee', async () => {
    const r = await call('POST', '/calls', { token: s.student.accessToken, body: { calleeMoodleUserId: s.tid, media: 'audio' } });
    await eventFor(s.teacherInbox, 'ring', r.body.call.id);
    const h = await call('POST', `/calls/${r.body.call.id}/hangup`, { token: s.student.accessToken });
    assert.equal(h.body.endReason, 'cancelled');
    assert.equal((await eventFor(s.teacherInbox, 'ended', r.body.call.id)).call.endReason, 'cancelled');
    const line = await callLine(s.teacher, s.key, r.body.call.id);
    assert.equal(line.call.outcome, 'missed');
    assert.equal(line.body, 'Appel audio manqué');
  });

  await step('nobody answers: the server ends the call as missed after the ring timeout', async () => {
    const r = await call('POST', '/calls', { token: s.student.accessToken, body: { calleeMoodleUserId: s.tid, media: 'video' } });
    const wait = Date.parse(r.body.call.ringUntil) - Date.now();
    console.log(`      waiting ~${Math.round(wait / 1000)} s for the ring timeout`);
    const ended = await until('the timeout', () => s.studentInbox.calls.find((e) => e.type === 'ended' && e.call.id === r.body.call.id), wait + 5000);
    assert.equal(ended.call.endReason, 'missed');
    assert.equal((await call('GET', '/calls/current', { token: s.teacher.accessToken })).body.call, null);
    assert.equal((await call('POST', `/calls/${r.body.call.id}/accept`, { token: s.teacher.accessToken })).status, 409, 'too late to answer');
    const line = await callLine(s.teacher, s.key, r.body.call.id);
    assert.equal(line.body, 'Appel vidéo manqué');
    const convs = (await call('GET', '/chat/conversations', { token: s.teacher.accessToken })).body;
    const conv = convs.find((c) => c.conversationKey === s.key || c.key === s.key);
    assert.ok(conv, 'conversation listed');
  });

  await step('invalid calls are refused: yourself (400), a stranger (403), a bad media (400)', async () => {
    assert.equal((await call('POST', '/calls', { token: s.student.accessToken, body: { calleeMoodleUserId: s.sid, media: 'audio' } })).status, 400);
    assert.equal((await call('POST', '/calls', { token: s.student.accessToken, body: { calleeMoodleUserId: 987654, media: 'audio' } })).status, 403);
    assert.equal((await call('POST', '/calls', { token: s.student.accessToken, body: { calleeMoodleUserId: s.tid, media: 'hologram' } })).status, 400);
    assert.equal((await call('POST', '/calls', { body: { calleeMoodleUserId: s.tid, media: 'audio' } })).status, 401);
  });

  await step('a file sent in the conversation reaches the other person in realtime and downloads intact', async () => {
    const bytes = new TextEncoder().encode(`Notes de cours ${Date.now()}\nÉté, à bientôt.\n`);
    const r = await upload(s.student, s.tid, new Blob([bytes], { type: 'text/plain' }), 'Résumé été.txt');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.kind, 'file');
    assert.equal(r.body.file.filename, 'Résumé été.txt');
    assert.equal(r.body.file.size, bytes.length);
    assert.equal(r.body.conversationKey, s.key);
    await until('the file packet over the inbox', () => s.teacherInbox.chat.find((m) => m.id === r.body.id && m.kind === 'file'));
    const res = await fetch(`${API}/chat/files/${r.body.file.id}/content`, { headers: { Authorization: `Bearer ${s.teacher.accessToken}` } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-disposition') ?? '', /^attachment;.*filename\*=UTF-8''R%C3%A9sum%C3%A9%20%C3%A9t%C3%A9\.txt/);
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
    const msgs = (await call('GET', `/chat/conversations/${encodeURIComponent(s.key)}/messages`, { token: s.teacher.accessToken })).body;
    assert.ok(msgs.some((m) => m.id === r.body.id && m.file?.id === r.body.file.id), 'listed in the thread');
    s.file = r.body.file;
  });

  await step('files: outsiders get 404, strangers cannot be sent files, 25 MB is the limit', async () => {
    const out = await fetch(`${API}/chat/files/${s.file.id}/content`, { headers: { Authorization: `Bearer ${s.other.accessToken}` } });
    assert.equal(out.status, 404);
    assert.equal((await fetch(`${API}/chat/files/${s.file.id}/content`)).status, 401);
    assert.equal((await upload(s.student, 987654, new Blob(['x']), 'x.txt')).status, 403);
    const big = await upload(s.student, s.tid, new Blob([new Uint8Array(25 * 1024 * 1024 + 1)]), 'trop-gros.bin');
    assert.equal(big.status, 413, JSON.stringify(big.body));
    assert.equal((await upload(s.student, s.tid, new Blob([]), 'vide.txt')).status, 400);
  });
} finally {
  for (const r of rooms) await r.disconnect().catch(() => {});
}
console.log(failures ? `\n${failures} step(s) failed` : '\nAll calls e2e steps passed');
process.exit(failures ? 1 : 0);
