import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { TokenCipher, moodleTokenContext } from './token-cipher.ts';

const key = randomBytes(32);
const cipher = new TokenCipher(key);
const ctx = moodleTokenContext(42);

test('round-trips a token', () => {
  const enc = cipher.encrypt('0123456789abcdef0123456789abcdef', ctx);
  assert.equal(cipher.decrypt(enc, ctx), '0123456789abcdef0123456789abcdef');
});

test('ciphertext never contains the plaintext and differs every time (random IV)', () => {
  const a = cipher.encrypt('secret-token', ctx);
  const b = cipher.encrypt('secret-token', ctx);
  assert.notEqual(a, b);
  assert.ok(!a.includes('secret-token'));
  assert.match(a, /^v1\./);
});

test('a token bound to one user cannot be decrypted as another user', () => {
  const enc = cipher.encrypt('tok', moodleTokenContext(42));
  assert.throws(() => cipher.decrypt(enc, moodleTokenContext(43)));
});

test('tampering is detected', () => {
  const enc = cipher.encrypt('tok', ctx);
  const parts = enc.split('.');
  const ct = Buffer.from(parts[3]!, 'base64url');
  ct[0] = ct[0]! ^ 0xff;
  parts[3] = ct.toString('base64url');
  assert.throws(() => cipher.decrypt(parts.join('.'), ctx));
});

test('a different key cannot decrypt', () => {
  const enc = cipher.encrypt('tok', ctx);
  assert.throws(() => new TokenCipher(randomBytes(32)).decrypt(enc, ctx));
});

test('rejects keys that are not 32 bytes and unknown formats', () => {
  assert.throws(() => new TokenCipher(randomBytes(16)));
  assert.throws(() => cipher.decrypt('v0.a.b.c', ctx));
  assert.throws(() => cipher.decrypt('garbage', ctx));
});
