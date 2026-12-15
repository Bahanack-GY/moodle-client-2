import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import { Databases } from '../db/databases.service.ts';

/** Local session lifetime. Short-ish: lab machines are shared. */
export const LOCAL_SESSION_TTL_SECONDS = 8 * 3600;

export interface LocalJwtPayload {
  sub: string; // profile id (= central user id)
}

/**
 * Signs/verifies the renderer's session tokens with a per-install secret
 * stored in the master DB (generated on first use, never leaves the machine).
 */
@Injectable()
export class SessionService {
  private secret: string | null = null;

  constructor(
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(Databases) private readonly dbs: Databases,
  ) {}

  async sign(profileId: string): Promise<string> {
    const payload: LocalJwtPayload = { sub: profileId };
    return this.jwt.signAsync(payload, { secret: await this.getSecret(), expiresIn: LOCAL_SESSION_TTL_SECONDS, algorithm: 'HS256' });
  }

  async verify(token: string): Promise<LocalJwtPayload> {
    return this.jwt.verifyAsync<LocalJwtPayload>(token, { secret: await this.getSecret(), algorithms: ['HS256'] });
  }

  private async getSecret(): Promise<string> {
    if (this.secret) return this.secret;
    const existing = await this.dbs.master.setting.findUnique({ where: { key: 'session_secret' } });
    if (existing) return (this.secret = existing.value);
    const value = randomBytes(48).toString('base64url');
    // upsert: two concurrent first logins must agree on one secret
    const row = await this.dbs.master.setting.upsert({
      where: { key: 'session_secret' },
      create: { key: 'session_secret', value },
      update: {},
    });
    return (this.secret = row.value);
  }
}
