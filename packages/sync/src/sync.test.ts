import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SyncStatus } from '@mc/types';
import { diagnose, resolve, nextCursor, SAFE_DELTA_SEC } from './index.ts';

const synced = (serverId: number | null) => ({ serverId, syncStatus: SyncStatus.SYNCED });
const pending = (serverId: number | null) => ({ serverId, syncStatus: SyncStatus.PENDING_PUSH });

test('record only on server is pulled', () => {
  assert.equal(diagnose(null, 1000, 500), 'PULL');
});

test('record absent everywhere does nothing', () => {
  assert.equal(diagnose(null, null, 500), 'NOTHING');
});

test('record created offline (no serverId) is always pushed', () => {
  assert.equal(diagnose(pending(null), null, 500), 'PUSH');
  assert.equal(diagnose(synced(null), 9999, 500), 'PUSH');
});

test('local-only change is pushed', () => {
  assert.equal(diagnose(pending(7), 400, 500), 'PUSH');
});

test('server-only change is pulled', () => {
  assert.equal(diagnose(synced(7), 600, 500), 'PULL');
});

test('change on both sides is a conflict', () => {
  assert.equal(diagnose(pending(7), 600, 500), 'CONFLICT');
});

test('nothing changed does nothing', () => {
  assert.equal(diagnose(synced(7), 400, 500), 'NOTHING');
});

test('first sync (no cursor) treats any server timestamp as changed', () => {
  assert.equal(diagnose(synced(7), 1, null), 'PULL');
  assert.equal(diagnose(pending(7), 1, null), 'CONFLICT');
});

test('server owns course content', () => {
  const r = resolve('course');
  assert.equal(r.winner, 'SERVER');
  assert.equal(r.action, 'PULL');
});

test('client owns the student submission — offline work is never discarded', () => {
  const r = resolve('assignment_submission');
  assert.equal(r.winner, 'CLIENT');
  assert.equal(r.action, 'PUSH');
  assert.match(r.message, /your version was kept/);
});

test('client owns chat messages (S9)', () => {
  assert.equal(resolve('chat_message').winner, 'CLIENT');
});

test('cursor subtracts the clock-skew safety delta', () => {
  assert.equal(nextCursor(10_000), 10_000 - SAFE_DELTA_SEC);
});
