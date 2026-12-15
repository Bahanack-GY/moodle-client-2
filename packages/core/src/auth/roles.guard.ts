import { ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiErrorCode, UserRole, type AuthUser } from '@mc/types';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators.ts';

/**
 * Role-based access control, enforced server-side in both tiers (cahier 3.2).
 * Runs after the tier's authentication guard has set request.user.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets);
    if (!required || required.length === 0) return true;

    const user = ctx.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (user && (user.role === UserRole.SUPERADMIN || required.includes(user.role))) return true;

    throw new ForbiddenException({ code: ApiErrorCode.FORBIDDEN, message: 'Insufficient role for this action' });
  }
}
