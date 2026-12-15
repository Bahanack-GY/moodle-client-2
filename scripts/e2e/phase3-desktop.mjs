// End-to-end test of the DESKTOP local backend + sync engine against the real
// central server and Moodle, with a fault-injecting proxy in between.
//
//   desktop local backend (this process, port 5191)  ->  proxy (5190)  ->  central (5000)  ->  Moodle
//
// Scenarios: profile add (online once), offline login, first sync, S6 (auto-sync on
// reconnect), S9 (chat "en attente" -> "envoyé"), S7 (connection cut after central
// applied a push: no duplicate), S12 (conflict on a server-owned record), lockout,
// profile deletion.
// Prereqs: stack up + moodle:setup + central server on :5000 started with AUTH_RATE_LIMIT_PER_MIN=100.
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const desktopDist = path.join(root, 'apps/desktop/dist');
const { startLocalBackend } = await import(pathToFileURL(path.join(desktopDist, 'local-backend.js')).href);
const { memorySecretBox } = await import(pathToFileURL(path.join(desktopDist, 'crypto/secret-box.js')).href);

const CENTRAL = process.env.E2E_CENTRAL ?? 'http://localhost:5000';
const PROXY_PORT = 5190;
const LOCAL_PORT = 5191;
const LOCAL = `http://127.0.0.1:${LOCAL_PORT}/api/v1`;
const STUDENT = { username: 'etu.fotso', password: 'Etu_Dev_2026!' };
/** Unique per run: the dev Moodle keeps data between runs, so assertions must only count this run's items. */
const RUN = Math.random().toString(36).slice(2, 8);

// ---------------------------------------------------------------- fault-injecting proxy
const proxy = { down: false, dropNextPushResponse: false, pushesSeen: 0, log: [] };
const proxyServer = http.createServer((req, res) => {
  const t0 = Date.now();
  const entry = { at: new Date().toISOString().slice(11, 23), req: `${req.method} ${req.url?.replace(/\?.*/, '')}`, outcome: 'pending' };
  proxy.log.push(entry);
  if (proxy.down) {
    entry.outcome = 'refused (down)';
    return req.socket.destroy(); // "no network"
  }
  const isPush = req.method === 'POST' && req.url?.endsWith('/sync/push');
  if (isPush) proxy.pushesSeen++;
  const upstream = http.request(`${CENTRAL}${req.url}`, { method: req.method, headers: req.headers }, (up) => {
    if (isPush && proxy.dropNextPushResponse) {
      proxy.dropNextPushResponse = false;
      up.resume();
      up.on('end', () => {
        entry.outcome = `DROPPED after upstream ${up.statusCode} (${Date.now() - t0}ms)`;
        req.socket.destroy(); // central applied it; the client never hears back (S7)
      });
      return;
    }
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
    up.on('end', () => (entry.outcome = `${up.statusCode} (${Date.now() - t0}ms)`));
  });
  upstream.on('error', () => req.socket.destroy());
  req.pipe(upstream);
});
await new Promise((r) => proxyServer.listen(PROXY_PORT, '127.0.0.1', r));

// ---------------------------------------------------------------- local backend
const dataDir = mkdtempSync(path.join(tmpdir(), 'mc-desktop-e2e-'));
const app = await startLocalBackend({
  port: LOCAL_PORT,
  rendererOrigin: 'http://localhost:5173',
  dataDir,
  centralUrl: `http://127.0.0.1:${PROXY_PORT}/api/v1`,
  secretBox: memorySecretBox(),
  deviceName: 'e2e-desktop',
  sync: { onlineIntervalMs: 1500, offlineMinMs: 300, offlineMaxMs: 1000, debounceMs: 150 },
});

let failures = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`  ✔ ${name}`);
  } catch (err) {
    failures++;
    console.log(`  ✖ ${name}\n      ${String(err?.stack ?? err).split('\n').slice(0, 25).join('\n      ')}`);
  }
}
async function call(base, method, p, { token, body } = {}) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const local = (m, p, o) => call(LOCAL, m, p, o);
const central = (m, p, o) => call(`${CENTRAL}/api/v1`, m, p, o);
async function until(what, fn, timeoutMs = 20_000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out waiting for: ${what}`);
}
const status = async (token) => (await local('GET', '/sync/status', { token })).body;

console.log('Phase 3 (desktop sync engine) e2e');
const s = {};

try {
  await step('adding a profile logs in to central once and links this device', async () => {
    const r = await local('POST', '/profiles', { body: STUDENT });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.username, STUDENT.username);
    s.profileId = r.body.id;
    const list = await local('GET', '/profiles');
    assert.equal(list.body.length, 1);
  });

  await step('offline-capable login issues a local session; unauthenticated calls are refused', async () => {
    assert.equal((await local('GET', '/courses')).status, 401);
    const r = await local('POST', '/auth/login', { body: { profileId: s.profileId, password: STUDENT.password } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    s.token = r.body.accessToken;
  });

  await step('first sync fills the local DB (courses, assignments, grades, events)', async () => {
    await until('first sync', async () => (await status(s.token)).phase === 'synced');
    const courses = await local('GET', '/courses', { token: s.token });
    assert.ok(courses.body.length >= 2, `courses: ${courses.body.length}`);
    const assignments = await local('GET', '/assignments', { token: s.token });
    assert.ok(assignments.body.length >= 2);
    s.assignment = assignments.body.find((a) => a.name.startsWith('TP1') && a.courseTitle === 'Génie Logiciel');
    assert.ok(s.assignment, 'GL TP1 missing');
    const detail = await local('GET', `/courses/${courses.body[0].id}`, { token: s.token });
    assert.ok(detail.body.sections.length >= 1);
    s.teacher = (await local('GET', '/courses', { token: s.token })) && 3; // prof.ngono has moodle id 3 in the seed
  });

  await step('S6/S9: offline, work is saved locally and shown "en attente"', async () => {
    proxy.down = true;
    await until('offline detected', async () => (await status(s.token)).phase === 'offline');
    const ev = await local('POST', '/events', {
      token: s.token,
      body: { name: 'Travail de groupe — IHM', description: 'Salle B12', timeStart: new Date(Date.now() + 2 * 86400e3).toISOString(), timeDuration: 5400 },
    });
    assert.equal(ev.status, 201, JSON.stringify(ev.body));
    assert.equal(ev.body.sync, 'pending');
    s.eventId = ev.body.id;
    const sub = await local('PUT', `/assignments/${s.assignment.id}/submission`, {
      token: s.token,
      body: { submissionText: '<p>Brouillon écrit sans connexion</p>', state: 'DRAFT' },
    });
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    assert.equal(sub.body.sync, 'pending');
    const msg = await local('POST', '/chat/messages', { token: s.token, body: { recipientMoodleUserId: 3, body: 'Bonjour Monsieur, je travaille hors ligne.' } });
    assert.equal(msg.status, 201);
    assert.equal(msg.body.sync, 'pending', 'chat must show "en attente" offline (S9)');
    s.msgId = msg.body.id;
    const st = await status(s.token);
    assert.equal(st.phase, 'offline');
    assert.equal(st.pendingCount, 3);
  });

  await step('offline login still works (no network needed)', async () => {
    const r = await local('POST', '/auth/login', { body: { profileId: s.profileId, password: STUDENT.password } });
    assert.equal(r.status, 200);
  });

  await step('S6: network returns -> sync runs on its own -> "Synchronisé à HH:MM"', async () => {
    proxy.down = false;
    const st = await until('auto-sync after reconnect', async () => {
      const x = await status(s.token);
      return x.phase === 'synced' && x.pendingCount === 0 ? x : null;
    });
    assert.ok(st.lastSyncedAt, 'lastSyncedAt must be set for "Synchronisé à HH:MM"');
    const msgs = await local('GET', `/chat/conversations/${encodeURIComponent('dm:3:' + 0)}/messages`, { token: s.token });
    void msgs;
    const convs = await local('GET', '/chat/conversations', { token: s.token });
    const mine = convs.body.flatMap((c) => (c.lastMessage ? [c.lastMessage] : [])).find((m) => m.id === s.msgId);
    assert.equal(mine?.sync, 'synced', 'chat must flip to "envoyé" after sync (S9)');
    const evs = await local('GET', '/events', { token: s.token });
    assert.equal(evs.body.find((e) => e.id === s.eventId)?.sync, 'synced');
    const a = await local('GET', `/assignments/${s.assignment.id}`, { token: s.token });
    assert.equal(a.body.submission.sync, 'synced');
  });

  await step('the offline work really reached Moodle (checked through central as the user)', async () => {
    const login = await central('POST', '/auth/login', { body: STUDENT });
    s.centralToken = login.body.accessToken;
    const pull = await central('GET', '/sync/pull', { token: s.centralToken });
    const ev = pull.body.changes.calendar_event.find((e) => e.id === s.eventId);
    assert.ok(ev?.data.serverId > 0, 'event missing in Moodle');
    const sub = pull.body.changes.assignment_submission.find((x) => x.data.assignmentId === s.assignment.id);
    assert.match(sub?.data.submissionText ?? '', /Brouillon écrit sans connexion/);
  });

  await step('S7: connection cut after central applied a push -> retried, no duplicate', async () => {
    proxy.dropNextPushResponse = true;
    const before = proxy.pushesSeen;
    const ev = await local('POST', '/events', {
      token: s.token,
      body: { name: `Coupure réseau — test S7 ${RUN}`, timeStart: new Date(Date.now() + 3 * 86400e3).toISOString(), timeDuration: 0 },
    });
    s.s7EventId = ev.body.id;
    let lastSeen;
    const seen = {};
    let maxStatusMs = 0;
    try {
      await until('push replayed and settled', async () => {
        const t0 = Date.now();
        const x = await status(s.token);
        maxStatusMs = Math.max(maxStatusMs, Date.now() - t0);
        seen[x.phase] = (seen[x.phase] ?? 0) + 1;
        lastSeen = { pushesSinceStart: proxy.pushesSeen - before, ...x };
        return proxy.pushesSeen >= before + 2 && x.phase === 'synced' && x.pendingCount === 0;
      }, 30_000);
    } catch (err) {
      const recent = proxy.log.slice(-6).map((e) => `${e.at} ${e.req} -> ${e.outcome}`).join('\n');
      throw new Error(`${err.message}\nphases seen: ${JSON.stringify(seen)}, slowest status call: ${maxStatusMs}ms\nlast state: ${JSON.stringify(lastSeen)}\nproxy log:\n${recent}`);
    }
    const pull = await central('GET', '/sync/pull', { token: s.centralToken });
    const copies = pull.body.changes.calendar_event.filter((e) => e.data.name === `Coupure réseau — test S7 ${RUN}`);
    assert.equal(copies.length, 1, `expected 1 event in central, got ${copies.length}`);
    assert.equal(copies[0].id, s.s7EventId, 'central must hold it under the id the desktop created');
  });

  await step('S12: same event changed on the web and offline -> server copy kept, user informed', async () => {
    // Desktop goes offline and edits the event...
    proxy.down = true;
    await until('offline', async () => (await status(s.token)).phase === 'offline');
    const local1 = await local('PUT', `/events/${s.eventId}`, {
      token: s.token,
      body: { name: 'Modifié sur le PC', timeStart: new Date(Date.now() + 2 * 86400e3).toISOString(), timeDuration: 5400 },
    });
    assert.equal(local1.status, 200, JSON.stringify(local1.body));
    // ...meanwhile the same event is changed from the web (central).
    const web = await central('PUT', `/events/${s.eventId}`, {
      token: s.centralToken,
      body: { name: 'Modifié sur le web', timeStart: new Date(Date.now() + 2 * 86400e3).toISOString(), timeDuration: 5400 },
    });
    assert.equal(web.status, 200, JSON.stringify(web.body));
    proxy.down = false;
    await until('conflict resolved', async () => {
      const x = await status(s.token);
      return x.phase === 'synced' && x.pendingCount === 0 && x.conflicts.length > 0;
    }, 30_000);
    const evs = await local('GET', '/events', { token: s.token });
    assert.equal(evs.body.find((e) => e.id === s.eventId)?.name, 'Modifié sur le web');
    const notes = await local('GET', '/sync/conflicts', { token: s.token });
    assert.ok(notes.body.some((n) => /server version was kept/.test(n.message)), JSON.stringify(notes.body));
    await local('POST', `/sync/conflicts/${notes.body[0].id}/seen`, { token: s.token });
  });

  await step('read-only course events cannot be edited locally', async () => {
    const evs = await local('GET', '/events', { token: s.token });
    const due = evs.body.find((e) => !e.editable);
    if (due) {
      const r = await local('PUT', `/events/${due.id}`, { token: s.token, body: { name: 'x', timeStart: due.timeStart, timeDuration: 0 } });
      assert.equal(r.status, 403);
    }
  });

  await step('deleting the profile wipes its local data and ends its sessions', async () => {
    const r = await local('DELETE', `/profiles/${s.profileId}`, { token: s.token });
    assert.equal(r.status, 204);
    assert.equal((await local('GET', '/courses', { token: s.token })).status, 401);
    assert.deepEqual(readdirSync(path.join(dataDir, 'profiles')).filter((f) => f.endsWith('.db')), []);
  });

  await step('shared machine: 5 wrong passwords lock the profile', async () => {
    const add = await local('POST', '/profiles', { body: STUDENT });
    const id = add.body.id;
    for (let i = 0; i < 5; i++) {
      const r = await local('POST', '/auth/login', { body: { profileId: id, password: 'mauvais' } });
      assert.equal(r.status, 401);
    }
    const locked = await local('POST', '/auth/login', { body: { profileId: id, password: STUDENT.password } });
    assert.equal(locked.status, 429);
    assert.equal(locked.body.code, 'TOO_MANY_ATTEMPTS');
  });
} finally {
  await app.close();
  proxyServer.close();
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} step(s) failed` : '\nAll Phase 3 desktop e2e steps passed');
process.exit(failures ? 1 : 0);
