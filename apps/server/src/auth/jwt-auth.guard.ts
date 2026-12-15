import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from '@mc/core';
import { ApiErrorCode, type AuthUser } from '@mc/types';
import { apiError } from '../common/api-error.ts';
import { AuthService, type JwtPayload } from './auth.service.ts';

/**
 * Global authentication guard (central tier). Every route needs a valid
 * Bearer JWT unless marked @Public(). The user is re-read from the DB on each
 * request so role changes and token-expiry flags apply immediately.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;

    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: AuthUser }>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw unauthenticated();

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw unauthenticated();
    }
    const user = await this.auth.findAuthUser(payload.sub);
    if (!user) throw unauthenticated();
    req.user = user;
    return true;
  }
}

const unauthenticated = () => apiError(401, ApiErrorCode.UNAUTHENTICATED, 'Authentication required');
