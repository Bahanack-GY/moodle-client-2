/**
 * @mc/core — shared NestJS modules, mounted by BOTH the central server and
 * the desktop's local backend. Each module exposes forRoot(...) so the host
 * app binds it to its own tier and datasource (repository ports).
 */
export { TIER, type Tier } from './tier.ts';

// auth primitives (each tier brings its own authentication guard)
export { Public, Roles, CurrentUser, IS_PUBLIC_KEY, ROLES_KEY } from './auth/decorators.ts';
export { RolesGuard } from './auth/roles.guard.ts';

// one error shape for every tier
export { ApiExceptionFilter } from './errors/api-exception.filter.ts';

// health
export { HealthModule } from './health/health.module.ts';
export { HealthController, type HealthResponse } from './health/health.controller.ts';

// courses
export { CoursesModule, type CoursesModuleOptions } from './courses/courses.module.ts';
export { CoursesController } from './courses/courses.controller.ts';
export { COURSES_REPOSITORY, type CoursesRepository } from './courses/courses.repository.ts';

// assignments, grades, events, chat, files
export { DomainModule, type DomainModuleOptions } from './domain/domain.module.ts';
export { dueEventName, type LinkedAssignment } from './domain/event-names.ts';
export { buildContacts, buildGradebook, TEACHING_ROLES, type GradebookInput } from './domain/gradebook.ts';
export {
  ASSIGNMENTS_PORT,
  GRADES_PORT,
  GRADING_PORT,
  QUIZZES_PORT,
  type QuizzesPort,
  EVENTS_PORT,
  CHAT_PORT,
  FILES_PORT,
  MAX_SUBMISSION_FILE_BYTES,
  type UploadedFileData,
  type AssignmentsPort,
  type GradesPort,
  type GradingPort,
  type EventsPort,
  type ChatPort,
  type FilesPort,
} from './domain/domain.ports.ts';
