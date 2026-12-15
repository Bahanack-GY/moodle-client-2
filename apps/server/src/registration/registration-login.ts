import { HttpException } from '@nestjs/common';
import { ApiErrorCode, type ApiErrorBody } from '@mc/types';
import type { PrismaClient } from '@mc/db/central';
import { verifyPassword } from './registration-files.ts';

/**
 * ADR-013: Moodle refused a login. Is it someone whose teacher application is
 * still pending, or was refused? Only answered when the password matches the
 * one given with the application (scrypt, timing-safe): nobody learns that a
 * username applied without knowing its password.
 */
export async function registrationLoginStatus(
  prisma: Pick<PrismaClient, 'teacherApplication'>,
  username: string,
  password: string,
): Promise<HttpException | null> {
  const app = await prisma.teacherApplication.findFirst({
    where: { username: username.trim().toLowerCase(), status: { in: ['PENDING', 'REJECTED'] }, passwordHash: { not: null } },
    orderBy: { createdAt: 'desc' },
  });
  if (!app?.passwordHash || !(await verifyPassword(password, app.passwordHash))) return null;
  const body: ApiErrorBody =
    app.status === 'PENDING'
      ? { statusCode: 403, code: ApiErrorCode.REGISTRATION_PENDING, message: 'Your teacher application is being reviewed' }
      : { statusCode: 403, code: ApiErrorCode.REGISTRATION_REJECTED, message: 'Your teacher application was refused', ...(app.reason ? { details: [app.reason] } : {}) };
  return new HttpException(body, 403);
}
