import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

/**
 * ADR-013 helpers, framework-free (unit-tested directly):
 *  - the real type of an uploaded identity document, from its first bytes;
 *  - private on-disk storage for those documents;
 *  - a scrypt password hash, so the login page can tell a pending applicant
 *    from a wrong password without keeping the password itself.
 */

export type SniffedType = 'application/pdf' | 'image/jpeg' | 'image/png';

/** PDF, JPEG or PNG by magic bytes; null for anything else (whatever its name or declared type). */
export function sniffDocumentType(data: Uint8Array): SniffedType | null {
  const starts = (sig: number[]) => data.length >= sig.length && sig.every((b, i) => data[i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'; // %PDF-
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  return null;
}

/** A display name safe for a Content-Disposition header and logs (no path, no control characters). */
export function safeFilename(name: string, type: SniffedType): string {
  const base = path.basename(name.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim().slice(0, 120);
  const ext = type === 'application/pdf' ? '.pdf' : type === 'image/png' ? '.png' : '.jpg';
  if (!base) return `document${ext}`;
  return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}${ext}`;
}

/** Documents live in <root>/<applicationId>/<random name>, readable by the server user only. */
export class RegistrationFileStore {
  constructor(private readonly root: string) {}

  private dir(applicationId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(applicationId)) throw new Error('Invalid application id');
    return path.join(path.resolve(this.root), applicationId);
  }

  async save(applicationId: string, data: Uint8Array): Promise<string> {
    const dir = this.dir(applicationId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const storedName = randomUUID();
    await writeFile(path.join(dir, storedName), data, { mode: 0o600, flag: 'wx' });
    return storedName;
  }

  async read(applicationId: string, storedName: string): Promise<Buffer> {
    if (!/^[0-9a-f-]{36}$/i.test(storedName)) throw new Error('Invalid stored name');
    return readFile(path.join(this.dir(applicationId), storedName));
  }

  /** Deletes every document of the application (after the decision, or a failed submission). */
  async removeAll(applicationId: string): Promise<void> {
    await rm(this.dir(applicationId), { recursive: true, force: true });
  }
}

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

/** "s1.<salt>.<hash>" (base64url), scrypt N=16384 r=8 p=1. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 32);
  return `s1.${salt.toString('base64url')}.${hash.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [v, salt, hash] = stored.split('.');
  if (v !== 's1' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64url'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
