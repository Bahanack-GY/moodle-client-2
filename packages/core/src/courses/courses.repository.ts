import type { AuthUser, CourseDetailDto, CourseDto, CourseParticipantDto } from '@mc/types';

/**
 * Port implemented by each tier: the central server over Postgres (rows
 * scoped by userId), the desktop over the user's own SQLite file. Shared
 * controllers depend only on this interface, never on a Prisma client.
 */
export interface CoursesRepository {
  listCourses(user: AuthUser): Promise<CourseDto[]>;
  getCourse(user: AuthUser, courseId: string): Promise<CourseDetailDto | null>;
  /** null when the course isn't the caller's (same 404 as getCourse). */
  listParticipants(user: AuthUser, courseId: string): Promise<CourseParticipantDto[] | null>;
}

export const COURSES_REPOSITORY = Symbol('MC_COURSES_REPOSITORY');
