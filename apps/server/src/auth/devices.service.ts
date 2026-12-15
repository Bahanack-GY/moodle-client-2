import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { ApiErrorCode, type AuthUser, type DeviceRegisterResponse, type LoginResponse } from '@mc/types';
import { apiError } from '../common/api-error.ts';
import { APP_CONFIG } from '../config/app-config.module.ts';
import type { AppConfig } from '../config/configuration.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { toAuthUser } from './auth-user.ts';
import type { JwtPayload } from './auth.service.ts';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Device sessions: a desktop install registers once (while the user is logged
 * in) and gets a long-lived device token. Background sync exchanges it for
 * short-lived access tokens, so the desktop never stores the password.
 * Only the SHA-256 of the token is stored; tokens are 256-bit random, so a
 * plain hash (no salt/KDF) is the right tool.
 */
@Injectable()
export class DevicesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async register(user: AuthUser, name: string): Promise<DeviceRegisterResponse> {
    const deviceToken = randomBytes(32).toString('base64url');
    const device = await this.prisma.deviceSession.create({
      data: { userId: user.id, name: name.slice(0, 100), tokenHash: hash(deviceToken) },
    });
    await this.prisma.auditLog.create({ data: { actorId: user.id, action: 'device.register', target: device.id } });
    return { deviceId: device.id, deviceToken };
  }

  async exchange(deviceToken: string): Promise<LoginResponse> {
    const device = await this.prisma.deviceSession.findUnique({
      where: { tokenHash: hash(deviceToken) },
      include: { user: true },
    });
    if (!device || device.revokedAt) {
      throw apiError(401, ApiErrorCode.UNAUTHENTICATED, 'Device not recognised or revoked');
    }
    await this.prisma.deviceSession.update({ where: { id: device.id }, data: { lastUsedAt: new Date() } });
    const payload: JwtPayload = { sub: device.userId };
    return {
      accessToken: await this.jwt.signAsync(payload),
      expiresIn: this.config.jwtTtlSeconds,
      user: toAuthUser(device.user),
    };
  }

  list(user: AuthUser) {
    return this.prisma.deviceSession.findMany({
      where: { userId: user.id, revokedAt: null },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revoke(user: AuthUser, deviceId: string): Promise<void> {
    const res = await this.prisma.deviceSession.updateMany({
      where: { id: deviceId, userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (res.count) await this.prisma.auditLog.create({ data: { actorId: user.id, action: 'device.revoke', target: deviceId } });
  }
}
