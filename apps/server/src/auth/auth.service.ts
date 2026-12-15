import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { detectRole, MoodleApiError, MoodleClient, type MoodleCourseUserProfile } from '@mc/moodle';
import { ApiErrorCode, type AuthUser, type LoginResponse } from '@mc/types';
import { apiError } from '../common/api-error.ts';
import { APP_CONFIG } from '../config/app-config.module.ts';
import type { AppConfig } from '../config/configuration.ts';
import { TokenCipher, moodleTokenContext } from '../crypto/token-cipher.ts';
import { toHttpError } from '../moodle/moodle-gateway.service.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { toAuthUser } from './auth-user.ts';
import { registrationLoginStatus } from '../registration/registration-login.ts';

export interface JwtPayload {
  sub: string; // our user id
}

/**
 * Central login is delegated to Moodle: Moodle checks the password, we keep
 * only the (encrypted) token it issues and our own short-lived JWT.
 */
@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);

  constructor(
    @Inject(MoodleClient) private readonly moodle: MoodleClient,
    @Inject(TokenCipher) private readonly cipher: TokenCipher,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async login(username: string, password: string): Promise<LoginResponse> {
    let token: string;
    try {
      token = await this.exchangeCredentials(username, password);
    } catch (err) {
      // ADR-013: a pending or refused teacher application explains the refusal (password checked first).
      if (err instanceof HttpException && (err.getResponse() as { code?: string })?.code === ApiErrorCode.INVALID_CREDENTIALS) {
        throw (await registrationLoginStatus(this.prisma, username, password)) ?? err;
      }
      throw err;
    }

    let siteInfo, courses;
    try {
      ({ data: siteInfo } = await this.moodle.getSiteInfo(token));
      ({ data: courses } = await this.moodle.getUserCourses(token, siteInfo.userid));
    } catch (err) {
      throw toHttpError(err);
    }

    // Roles per course; a failure here must not block login — fall back to student.
    let profiles: MoodleCourseUserProfile[] = [];
    try {
      ({ data: profiles } = await this.moodle.getCourseUserProfiles(token, siteInfo.userid, courses.map((c) => c.id)));
    } catch (err) {
      this.log.warn(`Role detection failed for ${siteInfo.username}: ${(err as Error).message}`);
    }
    const role = detectRole(siteInfo, profiles, this.config.superadminUsernames);

    const tokenEnc = this.cipher.encrypt(token, moodleTokenContext(siteInfo.userid));
    const now = new Date();
    const user = await this.prisma.user.upsert({
      where: { moodleUserId: siteInfo.userid },
      create: {
        moodleUserId: siteInfo.userid,
        username: siteInfo.username,
        name: siteInfo.fullname,
        role,
        moodleTokenEnc: tokenEnc,
        moodleTokenExpired: false,
        lastLoginAt: now,
      },
      update: {
        username: siteInfo.username,
        name: siteInfo.fullname,
        // Detected role is refreshed each login; a Superadmin's roleOverride (M2) still wins (see effectiveRole).
        role,
        moodleTokenEnc: tokenEnc,
        moodleTokenExpired: false,
        lastLoginAt: now,
      },
    });
    await this.audit(user.id, 'auth.login');

    const payload: JwtPayload = { sub: user.id };
    return {
      accessToken: await this.jwt.signAsync(payload),
      expiresIn: this.config.jwtTtlSeconds,
      user: toAuthUser(user),
    };
  }

  /** S11: Moodle rejected the stored token; get a new one with the user's password. */
  async reconnect(current: AuthUser, password: string): Promise<AuthUser> {
    const token = await this.exchangeCredentials(current.username, password);
    let siteInfo;
    try {
      ({ data: siteInfo } = await this.moodle.getSiteInfo(token));
    } catch (err) {
      throw toHttpError(err);
    }
    if (siteInfo.userid !== current.moodleUserId) {
      // Username now belongs to a different Moodle account: refuse to rebind.
      throw apiError(401, ApiErrorCode.INVALID_CREDENTIALS, 'These credentials belong to a different Moodle account');
    }
    const user = await this.prisma.user.update({
      where: { id: current.id },
      data: {
        moodleTokenEnc: this.cipher.encrypt(token, moodleTokenContext(siteInfo.userid)),
        moodleTokenExpired: false,
      },
    });
    await this.audit(user.id, 'auth.moodle_reconnect');
    return toAuthUser(user);
  }

  async findAuthUser(userId: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    return user ? toAuthUser(user) : null;
  }

  private async exchangeCredentials(username: string, password: string): Promise<string> {
    try {
      return await this.moodle.getToken(username, password);
    } catch (err) {
      if (err instanceof MoodleApiError && err.isInvalidLogin) {
        throw apiError(401, ApiErrorCode.INVALID_CREDENTIALS, 'Invalid username or password');
      }
      throw toHttpError(err);
    }
  }

  private async audit(actorId: string, action: string): Promise<void> {
    await this.prisma.auditLog.create({ data: { actorId, action } });
  }
}
