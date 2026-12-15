import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { ApiErrorCode, UserRole, type AuthUser, type LocalProfileDto, type LoginResponse } from '@mc/types';
import { CentralApiError, CentralClient, CentralUnreachableError } from '../central/central-client.ts';
import { LOCAL_OPTIONS, type LocalOptions } from '../config.ts';
import { Databases } from '../db/databases.service.ts';
import { SyncEngine } from '../sync/sync-engine.service.ts';
import { hashPassword, verifyPassword } from './password.ts';
import { LOCAL_SESSION_TTL_SECONDS, SessionService } from './session.service.ts';

const MAX_FAILURES = 5;

function apiError(status: number, code: ApiErrorCode, message: string, details?: string[]) {
  return new HttpException({ statusCode: status, code, message, ...(details ? { details } : {}) }, status);
}

/**
 * Local profiles + offline login (desktop).
 *  - Adding a profile needs the network ONCE: it logs in to central (Moodle
 *    checks the password), registers this device, and stores an scrypt hash
 *    of the password for offline logins + the encrypted device token for sync.
 *  - Logging in afterwards works fully offline.
 */
@Injectable()
export class LocalAuthService {
  private readonly log = new Logger(LocalAuthService.name);

  constructor(
    @Inject(Databases) private readonly dbs: Databases,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(CentralClient) private readonly central: CentralClient,
    @Inject(SyncEngine) private readonly sync: SyncEngine,
    @Inject(LOCAL_OPTIONS) private readonly opts: LocalOptions,
  ) {}

  async listProfiles(): Promise<LocalProfileDto[]> {
    const profiles = await this.dbs.master.profile.findMany({ orderBy: [{ lastLoginAt: 'desc' }, { name: 'asc' }] });
    return Promise.all(profiles.map(async (p) => ({
      id: p.id,
      username: p.username,
      name: p.name,
      role: p.role as UserRole,
      lastLoginAt: p.lastLoginAt?.toISOString() ?? null,
      pendingCount: await this.sync.pendingCount(p.id).catch(() => 0),
    })));
  }

  async addProfile(username: string, password: string): Promise<LocalProfileDto> {
    let login: LoginResponse;
    try {
      login = await this.central.login(username, password);
    } catch (err) {
      throw this.mapCentralError(err);
    }
    const device = await this.central
      .registerDevice(login.accessToken, this.opts.deviceName)
      .catch((err) => { throw this.mapCentralError(err); });

    const u = login.user;
    const passwordHash = await hashPassword(password);
    const deviceTokenEnc = this.opts.secretBox.encrypt(device.deviceToken);
    const existing = await this.dbs.master.profile.findUnique({ where: { id: u.id } });

    // Re-adding an existing profile refreshes its password hash and device link, keeping local data.
    const profile = existing
      ? await this.dbs.master.profile.update({
          where: { id: u.id },
          data: { username: u.username, name: u.name, role: u.role, moodleUserId: u.moodleUserId, passwordHash, failedAttempts: 0, lockedUntil: null },
        })
      : await this.dbs.master.profile.create({
          data: { id: u.id, username: u.username, name: u.name, role: u.role, moodleUserId: u.moodleUserId, passwordHash, dbFile: `${u.id}.db` },
        });

    const db = await this.dbs.forProfile(profile.id);
    await db.localUser.upsert({
      where: { id: u.id },
      create: { id: u.id, username: u.username, name: u.name, role: u.role, moodleUserId: u.moodleUserId, deviceTokenEnc, moodleTokenExpired: u.moodleTokenExpired },
      update: { username: u.username, name: u.name, role: u.role, moodleUserId: u.moodleUserId, deviceTokenEnc, moodleTokenExpired: u.moodleTokenExpired },
    });
    this.log.log(`Profile ${existing ? 'relinked' : 'added'}: ${u.username}`);
    return {
      id: profile.id, username: profile.username, name: profile.name, role: profile.role as UserRole,
      lastLoginAt: profile.lastLoginAt?.toISOString() ?? null, pendingCount: await this.sync.pendingCount(profile.id),
    };
  }

  /** Offline login. Brute-force protection: lock after MAX_FAILURES, doubling each further failure (max 1 h). */
  async login(profileId: string, password: string): Promise<LoginResponse> {
    const profile = await this.dbs.master.profile.findUnique({ where: { id: profileId } });
    if (!profile) throw apiError(401, ApiErrorCode.INVALID_CREDENTIALS, 'Invalid profile or password');

    const now = new Date();
    if (profile.lockedUntil && profile.lockedUntil > now) {
      throw apiError(429, ApiErrorCode.TOO_MANY_ATTEMPTS, 'Too many attempts, try again later', [profile.lockedUntil.toISOString()]);
    }

    if (!(await verifyPassword(password, profile.passwordHash))) {
      const failures = profile.failedAttempts + 1;
      const lockMinutes = failures >= MAX_FAILURES ? Math.min(60, 2 ** (failures - MAX_FAILURES)) : 0;
      await this.dbs.master.profile.update({
        where: { id: profile.id },
        data: { failedAttempts: failures, lockedUntil: lockMinutes ? new Date(now.getTime() + lockMinutes * 60_000) : null },
      });
      throw apiError(401, ApiErrorCode.INVALID_CREDENTIALS, 'Invalid profile or password');
    }

    await this.dbs.master.profile.update({ where: { id: profile.id }, data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: now } });
    const user = await this.authUser(profile.id);
    if (!user) throw apiError(401, ApiErrorCode.INVALID_CREDENTIALS, 'Invalid profile or password');
    this.sync.activate(profile.id); // start syncing this profile (S6)
    return { accessToken: await this.sessions.sign(profile.id), expiresIn: LOCAL_SESSION_TTL_SECONDS, user };
  }

  /** S11 on the desktop: forward the password to central to renew the Moodle token. */
  async reconnectMoodle(user: AuthUser, password: string): Promise<AuthUser> {
    try {
      const access = await this.sync.centralAccessToken(user.id);
      await this.central.reconnectMoodle(access, password);
    } catch (err) {
      throw this.mapCentralError(err);
    }
    const db = await this.dbs.forProfile(user.id);
    await db.localUser.update({ where: { id: user.id }, data: { moodleTokenExpired: false } });
    // Keep the offline hash in step if the Moodle password changed.
    await this.dbs.master.profile.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } });
    this.sync.poke();
    return (await this.authUser(user.id))!;
  }

  async deleteProfile(user: AuthUser, profileId: string): Promise<void> {
    if (user.id !== profileId) throw apiError(403, ApiErrorCode.FORBIDDEN, 'You can only remove your own profile');
    const profile = await this.dbs.master.profile.findUnique({ where: { id: profileId } });
    if (!profile) return;
    this.sync.deactivate(profileId);
    await this.dbs.closeProfile(profileId);
    this.dbs.deleteProfileFiles(profile.dbFile);
    await this.dbs.master.profile.delete({ where: { id: profileId } });
  }

  async authUser(profileId: string): Promise<AuthUser | null> {
    const profile = await this.dbs.master.profile.findUnique({ where: { id: profileId } });
    if (!profile) return null;
    const db = await this.dbs.forProfile(profileId);
    const lu = await db.localUser.findUnique({ where: { id: profileId } });
    return {
      id: profile.id,
      moodleUserId: profile.moodleUserId,
      username: profile.username,
      name: profile.name,
      role: profile.role as UserRole,
      moodleTokenExpired: lu?.moodleTokenExpired ?? false,
    };
  }

  private mapCentralError(err: unknown): HttpException {
    if (err instanceof HttpException) return err;
    if (err instanceof CentralUnreachableError) {
      return apiError(503, ApiErrorCode.CENTRAL_UNREACHABLE, 'This needs a connection to the server; you are offline');
    }
    if (err instanceof CentralApiError) {
      return new HttpException({ statusCode: err.status, code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) }, err.status);
    }
    return apiError(500, ApiErrorCode.CENTRAL_UNREACHABLE, 'Unexpected error');
  }
}
