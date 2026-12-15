import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from './password.ts';
import { memorySecretBox } from '../crypto/secret-box.ts';

test('hash verifies the right password and rejects others', async () => {
  const h = await hashPassword('Etu_Dev_2026!');
  assert.match(h, /^scrypt\$32768\$8\$1\$/);
  assert.equal(await verifyPassword('Etu_Dev_2026!', h), true);
  assert.equal(await verifyPassword('etu_dev_2026!', h), false);
  assert.equal(await verifyPassword('', h), false);
});

test('same password hashes differently each time (random salt)', async () => {
  assert.notEqual(await hashPassword('x'), await hashPassword('x'));
});

test('malformed or foreign hashes never verify', async () => {
  assert.equal(await verifyPassword('x', 'bcrypt$whatever'), false);
  assert.equal(await verifyPassword('x', 'scrypt$a$b$c$d$e'), false);
  assert.equal(await verifyPassword('x', ''), false);
});

test('secret box round-trips and does not leak plaintext', () => {
  const box = memorySecretBox();
  const enc = box.encrypt('device-token-123');
  assert.ok(!enc.includes('device-token-123'));
  assert.equal(box.decrypt(enc), 'device-token-123');
  assert.throws(() => memorySecretBox().decrypt(enc)); // other key
});
