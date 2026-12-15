import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { AuthUser, UserRole } from '@mc/types';

export const IS_PUBLIC_KEY = 'mc:isPublic';
export const ROLES_KEY = 'mc:roles';

/** Skip authentication for this route/controller (login, health). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Restrict a route/controller to these roles. SUPERADMIN always passes.
 * Routes without @Roles are open to any authenticated user.
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

/** Inject the authenticated user (set on the request by the tier's auth guard). */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
  if (!req.user) throw new Error('CurrentUser used on a route without authentication');
  return req.user;
});
