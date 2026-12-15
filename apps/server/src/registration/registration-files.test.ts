import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { hashPassword, RegistrationFileStore, safeFilename, sniffDocumentType, verifyPassword } from './registration-files.ts';

test('sniffDocumentType: PDF, PNG and JPEG by their first bytes only', () => {
  assert.equal(sniffDocumentType(new TextEncoder().encode('%PDF-1.4\n...')), 'application/pdf');
  assert.equal(sniffDocumentType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
  assert.equal(sniffDocumentType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffDocumentType(new TextEncoder().encode('<html><script>')), null);
  assert.equal(sniffDocumentType(new TextEncoder().encode('MZ\x90\x00')), null, 'an executable renamed .pdf is refused');
  assert.equal(sniffDocumentType(new Uint8Array()), null);
});

test('safeFilename: no path, no header-breaking characters, an extension that matches the content', () => {
  assert.equal(safeFilename('../../etc/passwd', 'application/pdf'), 'passwd.pdf');
  assert.equal(safeFilename('C:\\Users\\x\\CNI recto.png', 'image/png'), 'CNI recto.png');
  assert.equal(safeFilename('a"b\r\n.pdf', 'application/pdf'), 'ab.pdf');
  assert.equal(safeFilename('', 'image/jpeg'), 'document.jpg');
});

test('password hash: verifies the right password only', async () => {
  const h = await hashPassword('Prof_Dev_2026!');
  assert.match(h, /^s1\./);
  assert.equal(await verifyPassword('Prof_Dev_2026!', h), true);
  assert.equal(await verifyPassword('prof_dev_2026!', h), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.notEqual(await hashPassword('Prof_Dev_2026!'), h, 'salted');
});

test('file store: save, read back, remove the whole application folder; rejects odd ids', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mc-reg-'));
  try {
    const store = new RegistrationFileStore(root);
    const id = '6f1c2d3e-4b5a-4c6d-8e7f-001122334455';
    const name = await store.save(id, new TextEncoder().encode('%PDF-1.4'));
    assert.equal((await store.read(id, name)).toString(), '%PDF-1.4');
    await store.removeAll(id);
    assert.deepEqual(await readdir(root), []);
    await assert.rejects(store.save('../x', new Uint8Array([1])));
    await assert.rejects(store.read(id, '../../secret'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
