import { UserRole } from '@mc/types';
import type { MoodleCourseUserProfile, MoodleSiteInfo } from './types.ts';

/** Moodle role shortnames that make someone a teacher in our app. */
export const TEACHER_ROLE_SHORTNAMES = new Set(['editingteacher', 'teacher', 'manager', 'coursecreator']);

/**
 * Derive the app role from Moodle. Same idea as the previous prototype
 * (scan the user's roles in their courses), plus site admins and the
 * SUPERADMIN bootstrap list (M2).
 *
 *  1. username in superadminUsernames -> SUPERADMIN
 *  2. Moodle site administrator       -> ADMIN
 *  3. a teaching role in any course   -> TEACHER
 *  4. otherwise                       -> STUDENT
 */
export function detectRole(
  siteInfo: Pick<MoodleSiteInfo, 'username' | 'userissiteadmin'>,
  profiles: MoodleCourseUserProfile[],
  superadminUsernames: ReadonlySet<string> = new Set(),
): UserRole {
  if (superadminUsernames.has(siteInfo.username.toLowerCase())) return UserRole.SUPERADMIN;
  if (siteInfo.userissiteadmin) return UserRole.ADMIN;
  const teaches = profiles.some((p) => p.roles?.some((r) => TEACHER_ROLE_SHORTNAMES.has(r.shortname)));
  return teaches ? UserRole.TEACHER : UserRole.STUDENT;
}
