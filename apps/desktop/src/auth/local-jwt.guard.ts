import { HttpException, Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '@mc/core';
import { ApiErrorCode, type AuthUser } from '@mc/types';
import { LocalAuthService } from './local-auth.service.ts';
import { SessionService } from './session.service.ts';

const unauthenticated = () =>
  new HttpException({ statusCode: 401, code: ApiErrorCode.UNAUTHENTICATED, message: 'Authentication required' }, 401);

/** Global guard of the local backend: a valid local session token unless @Public(). */
@Injectable()
export class LocalJwtGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(LocalAuthService) private readonly auth: LocalAuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: AuthUser }>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw unauthenticated();
    let profileId: string;
    try {
      profileId = (await this.sessions.verify(token)).sub;
    } catch {
      throw unauthenticated();
    }
    // Re-read the profile each time: a deleted profile's sessions die immediately.
    const user = await this.auth.authUser(profileId).catch(() => null);
    if (!user) throw unauthenticated();
    req.user = user;
    return true;
  }
}
