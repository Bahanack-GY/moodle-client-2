import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserRole } from '@mc/types';
import { MoodleClient } from './client.ts';
import { MoodleApiError, MoodleUnreachableError } from './errors.ts';
import { flattenParams } from './params.ts';
import { detectRole } from './roles.ts';

interface Captured {
  url: string;
  body: URLSearchParams;
}

/** A fetch that records the request and returns a canned response. */
function fakeFetch(respond: () => Response | Promise<Response>, captured: Captured[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(input), body: new URLSearchParams(String(init?.body ?? '')) });
    return respond();
  }) as typeof fetch;
}

const json = (data: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json', ...headers } });

const client = (f: typeof fetch) => new MoodleClient({ baseUrl: 'http://moodle.test/', service: 'svc', fetchImpl: f });

test('flattenParams uses PHP bracket notation, 1/0 booleans, skips nulls', () => {
  assert.deepEqual(
    flattenParams({ userid: 5, courseids: [2, 3], userlist: [{ userid: 5, courseid: 2 }], flag: true, x: null }),
    [
      ['userid', '5'],
      ['courseids[0]', '2'],
      ['courseids[1]', '3'],
      ['userlist[0][userid]', '5'],
      ['userlist[0][courseid]', '2'],
      ['flag', '1'],
    ],
  );
});

test('call() posts token/function/format and returns data + server time from Date header', async () => {
  const cap: Captured[] = [];
  const c = client(fakeFetch(() => json([{ id: 1 }], { date: 'Mon, 14 Dec 2026 10:00:00 GMT' }), cap));
  const r = await c.call<{ id: number }[]>('core_x', { courseid: 7 }, 'TOKEN');
  assert.deepEqual(r.data, [{ id: 1 }]);
  assert.equal(r.serverTime, Date.UTC(2026, 11, 14, 10, 0, 0) / 1000);
  assert.equal(cap[0]!.url, 'http://moodle.test/webservice/rest/server.php');
  assert.equal(cap[0]!.body.get('wstoken'), 'TOKEN');
  assert.equal(cap[0]!.body.get('wsfunction'), 'core_x');
  assert.equal(cap[0]!.body.get('moodlewsrestformat'), 'json');
  assert.equal(cap[0]!.body.get('courseid'), '7');
});

test('HTTP 200 + exception body becomes MoodleApiError', async () => {
  const c = client(fakeFetch(() => json({ exception: 'moodle_exception', errorcode: 'nopermissions', message: 'No' })));
  await assert.rejects(c.call('core_x', {}, 'T'), (e: unknown) => {
    assert.ok(e instanceof MoodleApiError);
    assert.equal(e.errorcode, 'nopermissions');
    assert.equal(e.isTokenError, false);
    return true;
  });
});

test('invalidtoken is flagged as a token error (drives S11 reconnect)', async () => {
  const c = client(fakeFetch(() => json({ exception: 'moodle_exception', errorcode: 'invalidtoken', message: 'Invalid token' })));
  await assert.rejects(c.call('core_x', {}, 'T'), (e: unknown) => e instanceof MoodleApiError && e.isTokenError);
});

test('network failure becomes MoodleUnreachableError, not a token error', async () => {
  const c = client((async () => {
    throw new TypeError('fetch failed');
  }) as typeof fetch);
  await assert.rejects(c.call('core_x', {}, 'T'), MoodleUnreachableError);
});

test('HTTP 5xx and non-JSON bodies are treated as unreachable', async () => {
  await assert.rejects(client(fakeFetch(() => new Response('oops', { status: 502 }))).call('f', {}, 'T'), MoodleUnreachableError);
  await assert.rejects(client(fakeFetch(() => new Response('<html>login</html>', { status: 200 }))).call('f', {}, 'T'), MoodleUnreachableError);
});

test('requests time out', async () => {
  const hang = (async (_u: unknown, init?: RequestInit) =>
    new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)))) as typeof fetch;
  const c = new MoodleClient({ baseUrl: 'http://moodle.test', service: 's', fetchImpl: hang, timeoutMs: 20 });
  await assert.rejects(c.call('f', {}, 'T'), MoodleUnreachableError);
});

test('getToken sends credentials in the POST body, never the URL', async () => {
  const cap: Captured[] = [];
  const c = client(fakeFetch(() => json({ token: 'abc123' }), cap));
  assert.equal(await c.getToken('alice', 'p@ss w0rd'), 'abc123');
  assert.equal(cap[0]!.url, 'http://moodle.test/login/token.php');
  assert.ok(!cap[0]!.url.includes('alice') && !cap[0]!.url.includes('w0rd'));
  assert.equal(cap[0]!.body.get('password'), 'p@ss w0rd');
  assert.equal(cap[0]!.body.get('service'), 'svc');
});

test('getToken surfaces invalidlogin', async () => {
  const c = client(fakeFetch(() => json({ error: 'Invalid login, please try again', errorcode: 'invalidlogin' })));
  await assert.rejects(c.getToken('a', 'b'), (e: unknown) => e instanceof MoodleApiError && e.isInvalidLogin);
});

test('detectRole: superadmin list > site admin > teaching role > student', () => {
  const teacherProfile = [{ id: 1, roles: [{ roleid: 3, name: 'Teacher', shortname: 'editingteacher' }] }];
  const studentProfile = [{ id: 1, roles: [{ roleid: 5, name: 'Student', shortname: 'student' }] }];
  assert.equal(detectRole({ username: 'Admin', userissiteadmin: true }, [], new Set(['admin'])), UserRole.SUPERADMIN);
  assert.equal(detectRole({ username: 'boss', userissiteadmin: true }, studentProfile), UserRole.ADMIN);
  assert.equal(detectRole({ username: 'prof', userissiteadmin: false }, teacherProfile), UserRole.TEACHER);
  assert.equal(detectRole({ username: 'eleve' }, studentProfile), UserRole.STUDENT);
  assert.equal(detectRole({ username: 'nobody' }, []), UserRole.STUDENT);
});
