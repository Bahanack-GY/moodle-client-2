import type { PrismaService } from '../prisma/prisma.service.ts';

/**
 * Display names for Moodle user ids, as seen by `userId`: names from that
 * user's course participants first, then any account known to the central
 * server (people outside the user's courses, e.g. an administrator).
 */
export async function displayNames(prisma: PrismaService, userId: string, moodleUserIds: number[]): Promise<Map<number, string>> {
  const ids = [...new Set(moodleUserIds)];
  if (!ids.length) return new Map();
  const [people, accounts] = await Promise.all([
    prisma.courseParticipant.findMany({ where: { userId, moodleUserId: { in: ids } }, select: { moodleUserId: true, fullname: true } }),
    prisma.user.findMany({ where: { moodleUserId: { in: ids } }, select: { moodleUserId: true, name: true } }),
  ]);
  const names = new Map(accounts.map((a) => [a.moodleUserId, a.name]));
  for (const p of people) names.set(p.moodleUserId, p.fullname);
  return names;
}
