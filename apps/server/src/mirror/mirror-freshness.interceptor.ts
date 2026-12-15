import { Inject, Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { from, switchMap, type Observable } from 'rxjs';
import { API_PREFIX, type AuthUser } from '@mc/types';
import { APP_CONFIG } from '../config/app-config.module.ts';
import type { AppConfig } from '../config/configuration.ts';
import { MoodleMirrorService } from './moodle-mirror.service.ts';

/**
 * Web clients read the central mirror directly and never run a sync, so the
 * server keeps each user's mirror fresh itself, on their GET requests.
 * Routes that manage their own Moodle traffic, or don't read mirrored data, are skipped.
 */
const SKIP = /^\/(sync|auth|admin|health|config|realtime|calls|authoring|catalogue|enrolment-requests|registration|chat\/files|chat\/realtime-token|courses\/refresh)(\/|$|\?)/;

@Injectable()
export class MirrorFreshnessInterceptor implements NestInterceptor {
  constructor(
    @Inject(MoodleMirrorService) private readonly mirror: MoodleMirrorService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{ method: string; path: string; user?: AuthUser }>();
    const route = req.path.replace(`/${API_PREFIX}`, '');
    if (req.method !== 'GET' || !req.user || SKIP.test(route)) return next.handle();
    return from(this.mirror.ensureFresh(req.user, this.config.mirrorMaxAgeSec * 1000)).pipe(switchMap(() => next.handle()));
  }
}
