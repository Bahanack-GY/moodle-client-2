import type { User } from '@mc/db/central';
import { UserRole, type AuthUser } from '@mc/types';

/** A Superadmin's manual role assignment (M2) wins over the role detected from Moodle. */
export function effectiveRole(u: Pick<User, 'role' | 'roleOverride'>): UserRole {
  return (u.roleOverride ?? u.role) as UserRole;
}

/** DB row -> the AuthUser shape exposed on request.user and to clients. */
export function toAuthUser(u: User): AuthUser {
  return {
    id: u.id,
    moodleUserId: u.moodleUserId,
    username: u.username,
    name: u.name,
    role: effectiveRole(u),
    moodleTokenExpired: u.moodleTokenExpired,
  };
}
