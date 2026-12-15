import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { MoodleApiError, MoodleClient, MoodleUnreachableError } from '@mc/moodle';
import { ApiErrorCode } from '@mc/types';
import { apiError } from '../common/api-error.ts';
import { TokenCipher, moodleTokenContext } from '../crypto/token-cipher.ts';
import { PrismaService } from '../prisma/prisma.service.ts';

/** What a gateway callback receives: a ready client and the user's decrypted token. */
export interface MoodleSession {
  client: MoodleClient;
  token: string;
  moodleUserId: number;
}

/**
 * The only path from the central server to Moodle on a user's behalf.
 * Decrypts the stored token, runs the call, and translates failures:
 *  - Moodle rejected the token -> mark user.moodleTokenExpired, 401 MOODLE_REAUTH_REQUIRED (S11)
 *  - Moodle unreachable        -> 503 MOODLE_UNREACHABLE (not the user's fault; retry)
 *  - other Moodle error        -> 502 MOODLE_ERROR
 */
@Injectable()
export class MoodleGateway {
  private readonly log = new Logger(MoodleGateway.name);

  constructor(
    @Inject(MoodleClient) private readonly client: MoodleClient,
    @Inject(TokenCipher) private readonly cipher: TokenCipher,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async run<T>(userId: string, fn: (s: MoodleSession) => Promise<T>): Promise<T> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.moodleTokenEnc || user.moodleTokenExpired) {
      throw apiError(401, ApiErrorCode.MOODLE_REAUTH_REQUIRED, 'Moodle session expired: reconnect with your password');
    }

    let token: string;
    try {
      token = this.cipher.decrypt(user.moodleTokenEnc, moodleTokenContext(user.moodleUserId));
    } catch {
      // Key rotated or row tampered with: the stored token is unusable.
      this.log.warn(`Stored Moodle token for user ${user.id} could not be decrypted`);
      await this.markExpired(user.id);
      throw apiError(401, ApiErrorCode.MOODLE_REAUTH_REQUIRED, 'Moodle session expired: reconnect with your password');
    }

    try {
      return await fn({ client: this.client, token, moodleUserId: user.moodleUserId });
    } catch (err) {
      if (err instanceof MoodleApiError && err.isTokenError) await this.markExpired(user.id);
      throw toHttpError(err);
    }
  }

  private async markExpired(userId: string): Promise<void> {
    await this.prisma.user.update({ where: { id: userId }, data: { moodleTokenExpired: true } });
  }
}

/** Map Moodle client errors to API errors; pass anything else through. */
export function toHttpError(err: unknown): unknown {
  if (err instanceof HttpException) return err;
  if (err instanceof MoodleUnreachableError) {
    return apiError(503, ApiErrorCode.MOODLE_UNREACHABLE, 'Moodle is unreachable, try again later', err);
  }
  if (err instanceof MoodleApiError) {
    if (err.isTokenError) {
      return apiError(401, ApiErrorCode.MOODLE_REAUTH_REQUIRED, 'Moodle session expired: reconnect with your password', err);
    }
    return apiError(502, ApiErrorCode.MOODLE_ERROR, `Moodle error (${err.errorcode}): ${err.message}`, err);
  }
  return err;
}
