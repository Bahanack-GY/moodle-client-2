import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { CoursesModule, DomainModule, HealthModule, RolesGuard } from '@mc/core';
import { CentralAssignments, CentralChat, CentralEvents, CentralFiles, CentralGrades, CentralGrading } from './domain/central-domain.ts';
import { AppConfigModule } from './config/app-config.module.ts';
import { PrismaModule } from './prisma/prisma.module.ts';
import { MoodleModule } from './moodle/moodle.module.ts';
import { AuthModule } from './auth/auth.module.ts';
import { JwtAuthGuard } from './auth/jwt-auth.guard.ts';
import { CentralCoursesRepository } from './courses/central-courses.repository.ts';
import { CourseImportController } from './courses/course-import.controller.ts';
import { MoodleMirrorService } from './mirror/moodle-mirror.service.ts';
import { MirrorFreshnessInterceptor } from './mirror/mirror-freshness.interceptor.ts';
import { SyncController } from './sync/sync.controller.ts';
import { AdminController, PublicConfigController, TeachingController } from './admin/admin.controller.ts';
import { AdminService } from './admin/admin.service.ts';
import { RealtimeModule } from './realtime/realtime.module.ts';
import { CallsModule } from './calls/calls.module.ts';
import { QuizModule } from './quiz/quiz.module.ts';
import { CentralQuizzes } from './quiz/central-quizzes.ts';
import { SyncPullService } from './sync/sync-pull.service.ts';
import { SyncPushService } from './sync/sync-push.service.ts';
import { AuthoringController } from './authoring/authoring.controller.ts';
import { AuthoringService } from './authoring/authoring.service.ts';
import { EnrolmentRequestsController, EnrolmentWindowsController, RegistrationController, TeacherApplicationsController } from './registration/registration.controller.ts';
import { RegistrationService } from './registration/registration.service.ts';

/**
 * Central server root module.
 * Shared modules from @mc/core are mounted with the 'central' tier and
 * Postgres-backed repositories. Guards run in order: authenticate (JWT), then
 * authorise (roles).
 */
@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    MoodleModule,
    RealtimeModule,
    CallsModule,
    QuizModule,
    AuthModule,
    HealthModule.forRoot('central'),
    CoursesModule.forRoot({ repository: CentralCoursesRepository }),
    DomainModule.forRoot({
      assignments: CentralAssignments,
      grades: CentralGrades,
      grading: CentralGrading,
      quizzes: CentralQuizzes,
      events: CentralEvents,
      chat: CentralChat,
      files: CentralFiles,
      // SyncPushService is defined in this module; the domain module needs its own instance binding.
      providers: [SyncPushService],
    }),
  ],
  controllers: [
    CourseImportController, SyncController, AdminController, PublicConfigController, TeachingController, AuthoringController,
    RegistrationController, EnrolmentRequestsController, EnrolmentWindowsController, TeacherApplicationsController,
  ],
  providers: [
    AdminService,
    AuthoringService,
    RegistrationService,
    MoodleMirrorService,
    SyncPullService,
    SyncPushService,
    { provide: APP_GUARD, useExisting: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Web clients never sync: keep their Moodle mirror fresh on their reads.
    { provide: APP_INTERCEPTOR, useClass: MirrorFreshnessInterceptor },
  ],
})
export class AppModule {}
