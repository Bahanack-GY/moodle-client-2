import 'reflect-metadata';
import { BadRequestException, Global, Module, ValidationPipe, type DynamicModule, type INestApplication } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import path from 'node:path';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { ApiExceptionFilter, CoursesModule, DomainModule, HealthModule, RolesGuard } from '@mc/core';
import { API_PREFIX, ApiErrorCode, type ApiErrorBody } from '@mc/types';
import { LocalAuthController } from './auth/local-auth.controller.ts';
import { LocalAuthService } from './auth/local-auth.service.ts';
import { LocalJwtGuard } from './auth/local-jwt.guard.ts';
import { SessionService } from './auth/session.service.ts';
import { CentralClient } from './central/central-client.ts';
import { LOCAL_OPTIONS, type LocalOptions } from './config.ts';
import { Databases } from './db/databases.service.ts';
import {
  LocalAssignments,
  LocalChat,
  LocalCoursesRepository,
  LocalEvents,
  LocalFiles,
  LocalGrades,
  LocalGrading,
} from './domain/local-domain.ts';
import { SyncController } from './sync/sync.controller.ts';
import { LocalConfigController } from './domain/local-config.controller.ts';
import { LocalRealtimeController } from './domain/local-realtime.controller.ts';
import { LocalCallsController } from './domain/local-calls.controller.ts';
import { LocalAuthoringController } from './domain/local-authoring.controller.ts';
import { LocalRegistrationController } from './domain/local-registration.controller.ts';
import { LocalQuizzes } from './domain/local-quizzes.ts';
import { SyncEngine } from './sync/sync-engine.service.ts';

/** Infrastructure every local feature module uses (global so shared @mc/core modules can inject it). */
@Global()
@Module({})
class LocalInfraModule {
  static forRoot(opts: LocalOptions): DynamicModule {
    return {
      module: LocalInfraModule,
      imports: [JwtModule.register({})],
      providers: [
        { provide: LOCAL_OPTIONS, useValue: opts },
        { provide: CentralClient, useFactory: () => new CentralClient(opts.centralUrl) },
        Databases,
        SyncEngine,
        SessionService,
      ],
      exports: [LOCAL_OPTIONS, CentralClient, Databases, SyncEngine, SessionService],
    };
  }
}

/**
 * The desktop's LOCAL backend: the same shared modules and routes as the
 * central server, bound to the 'local' tier and per-profile SQLite. Works
 * with no network; syncs with central when it can (ADR-004).
 */
@Module({})
export class LocalAppModule {
  static forRoot(opts: LocalOptions): DynamicModule {
    return {
      module: LocalAppModule,
      imports: [
        LocalInfraModule.forRoot(opts),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
        HealthModule.forRoot('local'),
        CoursesModule.forRoot({ repository: LocalCoursesRepository }),
        DomainModule.forRoot({
          assignments: LocalAssignments, grades: LocalGrades, grading: LocalGrading, quizzes: LocalQuizzes, events: LocalEvents, chat: LocalChat, files: LocalFiles,
        }),
      ],
      controllers: [LocalAuthController, SyncController, LocalRealtimeController, LocalCallsController, LocalConfigController, LocalAuthoringController, LocalRegistrationController],
      providers: [
        LocalAuthService,
        LocalJwtGuard,
        { provide: APP_GUARD, useExisting: LocalJwtGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    };
  }
}

export interface LocalBackendOptions extends LocalOptions {
  port: number;
  /** Only this origin (the renderer) may call the local API. */
  rendererOrigin: string;
  /** Bind address. Loopback only: devices are shared (cahier 4.2). */
  host?: string;
  /** Packaged app: serve the built web UI from here (same origin as the API, no dev server). */
  webRoot?: string;
}

export async function startLocalBackend(opts: LocalBackendOptions): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(LocalAppModule.forRoot(opts), {
    logger: ['error', 'warn', 'log'],
    // Without this, any website open in the user's browser could call the local API.
    cors: { origin: [opts.rendererOrigin] },
  });
  app.setGlobalPrefix(API_PREFIX);
  if (opts.webRoot) {
    app.useStaticAssets(opts.webRoot, { index: false, fallthrough: true });
    // Single-page app: any non-API GET serves index.html (client-side routing).
    const indexHtml = path.join(opts.webRoot, 'index.html');
    app.use((req: { method: string; path: string }, res: { sendFile(p: string): void }, next: () => void) => {
      if (req.method === 'GET' && !req.path.startsWith(`/${API_PREFIX}`)) return res.sendFile(indexHtml);
      next();
    });
  }
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      exceptionFactory: (errors) => {
        const body: ApiErrorBody = {
          statusCode: 400,
          code: ApiErrorCode.VALIDATION_FAILED,
          message: 'Invalid request',
          details: errors.flatMap((e) => Object.values(e.constraints ?? {})),
        };
        return new BadRequestException(body);
      },
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();
  await app.listen(opts.port, opts.host ?? '127.0.0.1');
  return app;
}
