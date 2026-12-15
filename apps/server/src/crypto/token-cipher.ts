import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypts Moodle tokens at rest (M6) with AES-256-GCM.
 *
 * Format: v1.<iv>.<authTag>.<ciphertext>   (base64url parts)
 *
 * `context` is bound as additional authenticated data: a ciphertext produced
 * for one user (context "moodle-token:42") cannot be decrypted under another
 * user's context, so copying a token between rows in the DB doesn't work.
 *
 * Framework-free on purpose (unit-tested directly; provided to Nest by factory).
 */
export class TokenCipher {
  private static readonly VERSION = 'v1';

  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error('TokenCipher key must be 32 bytes');
  }

  encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [TokenCipher.VERSION, b64(iv), b64(tag), b64(ct)].join('.');
  }

  /** Throws if the value was tampered with, or the key/context don't match. */
  decrypt(payload: string, context: string): string {
    const [version, iv, tag, ct] = payload.split('.');
    if (version !== TokenCipher.VERSION || !iv || !tag || ct === undefined) {
      throw new Error('Unrecognised encrypted token format');
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
  }
}

export const moodleTokenContext = (moodleUserId: number) => `moodle-token:${moodleUserId}`;

function b64(b: Buffer): string {
  return b.toString('base64url');
}
