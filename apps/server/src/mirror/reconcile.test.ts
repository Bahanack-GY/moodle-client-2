import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffRows, differs } from './reconcile.ts';

const row = (id: string, serverId: number | null, extra: Record<string, unknown> = {}) => ({ id, serverId, ...extra });

test('new Moodle items are created, missing ones deleted, identical ones untouched', () => {
  const existing = [row('a', 1, { name: 'A' }), row('b', 2, { name: 'B' }), row('c', 3, { name: 'C' })];
  const incoming = [
    { serverId: 1, data: { name: 'A' } }, // unchanged
    { serverId: 2, data: { name: 'B2' } }, // changed
    { serverId: 4, data: { name: 'D' } }, // new
  ];
  const d = diffRows(existing, incoming);
  assert.deepEqual(d.toCreate.map((x) => x.serverId), [4]);
  assert.deepEqual(d.toUpdate, [{ id: 'b', data: { name: 'B2' } }]);
  assert.deepEqual(d.toDelete, ['c']);
  assert.equal(d.unchanged, 1);
});

test('rows without a serverId (created on a client, not yet in Moodle) are never deleted', () => {
  const d = diffRows([row('local', null, { name: 'x' })], []);
  assert.deepEqual(d.toDelete, []);
});

test('dates compare by time, not identity; null and undefined are equal', () => {
  assert.equal(differs({ when: new Date(1000), note: null }, { when: new Date(1000), note: undefined }), false);
  assert.equal(differs({ when: new Date(1000) }, { when: new Date(2000) }), true);
  assert.equal(differs({ when: null }, { when: new Date(0) }), true);
});

test('arrays compare element-wise; only keys present in the incoming data matter', () => {
  assert.equal(differs({ roles: ['student'], extra: 1 }, { roles: ['student'] }), false);
  assert.equal(differs({ roles: ['student'] }, { roles: ['editingteacher'] }), true);
});

test('a repeated Moodle item is handled once', () => {
  const d = diffRows([], [
    { serverId: 9, data: { n: 1 } },
    { serverId: 9, data: { n: 2 } },
  ]);
  assert.equal(d.toCreate.length, 1);
  assert.deepEqual(d.toCreate[0]!.data, { n: 1 });
});
