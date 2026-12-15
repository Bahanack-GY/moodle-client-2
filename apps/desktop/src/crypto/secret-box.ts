import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypts small secrets at rest on this device (the central device token).
 * In the app: Electron safeStorage (Windows DPAPI: bound to the Windows user
 * account, so another account on a shared PC can't read it).
 * In tests: an in-memory AES-256-GCM key.
 */
export interface SecretBox {
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

/** Electron safeStorage adapter; constructed in the main process only. */
export function electronSecretBox(safeStorage: {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}): SecretBox {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('OS-level encryption (safeStorage) is unavailable; refusing to store credentials in clear');
  }
  return {
    encrypt: (s) => safeStorage.encryptString(s).toString('base64'),
    decrypt: (c) => safeStorage.decryptString(Buffer.from(c, 'base64')),
  };
}

/** Test/dev-only box with a process-lifetime random key. */
export function memorySecretBox(key = randomBytes(32)): SecretBox {
  return {
    encrypt(s) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(s, 'utf8'), c.final()]);
      return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.');
    },
    decrypt(s) {
      const [iv, tag, ct] = s.split('.').map((x) => Buffer.from(x, 'base64url'));
      const d = createDecipheriv('aes-256-gcm', key, iv!);
      d.setAuthTag(tag!);
      return Buffer.concat([d.update(ct!), d.final()]).toString('utf8');
    },
  };
}
