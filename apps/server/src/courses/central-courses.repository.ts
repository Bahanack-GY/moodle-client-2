import { Inject, Injectable } from '@nestjs/common';
import type { CoursesRepository } from '@mc/core';
import type { Course } from '@mc/db/central';
import { toParticipantDtos, UserRole, type AuthUser, type CourseDetailDto, type CourseDto, type CourseParticipantDto } from '@mc/types';
import { TEACHER_ROLE_SHORTNAMES } from '@mc/moodle';
import { PrismaService } from '../prisma/prisma.service.ts';

/** Central implementation of the shared CoursesRepository port: every query is scoped to the caller. */
@Injectable()
export class CentralCoursesRepository implements CoursesRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private teachersByCourse(userId: string) {
    return teachersOf(this.prisma, userId);
  }

  async listCourses(user: AuthUser): Promise<CourseDto[]> {
    const rows = await this.prisma.course.findMany({
      where: { userId: user.id },
      orderBy: [{ startDate: 'desc' }, { title: 'asc' }],
    });
    const teachers = await this.teachersByCourse(user.id);
    return rows.map((c) => toCourseDto(c, teachers.get(c.id) ?? []));
  }

  async getCourse(user: AuthUser, courseId: string): Promise<CourseDetailDto | null> {
    const row = await this.prisma.course.findFirst({
      where: { id: courseId, userId: user.id },
      include: {
        sections: {
          orderBy: { sectionIndex: 'asc' },
          include: { modules: { orderBy: { sortOrder: 'asc' }, include: { files: true } } },
        },
      },
    });
    if (!row) return null;
    const teachers = await this.teachersByCourse(user.id);
    const teachesHere = await this.prisma.courseParticipant.count({
      where: { userId: user.id, courseId: row.id, moodleUserId: user.moodleUserId, roles: { hasSome: [...TEACHER_ROLE_SHORTNAMES] } },
    });
    return {
      ...toCourseDto(row, teachers.get(row.id) ?? []),
      canEdit: teachesHere > 0 || user.role === UserRole.ADMIN || user.role === UserRole.SUPERADMIN,
      sections: row.sections.map((s) => ({
        id: s.id,
        serverId: s.serverId,
        name: s.name,
        sectionIndex: s.sectionIndex,
        summary: s.summary,
        visible: s.visible,
        modules: s.modules.map((m) => ({
          id: m.id,
          serverId: m.serverId,
          name: m.name,
          modType: m.modType,
          visible: m.visible,
          description: m.description,
          externalUrl: m.externalUrl,
          files: m.files.map((f) => ({ id: f.id, filename: f.filename, mimeType: f.mimeType, fileSize: f.fileSize })),
        })),
      })),
    };
  }

  async listParticipants(user: AuthUser, courseId: string): Promise<CourseParticipantDto[] | null> {
    const course = await this.prisma.course.findFirst({ where: { id: courseId, userId: user.id }, select: { id: true } });
    if (!course) return null;
    const rows = await this.prisma.courseParticipant.findMany({
      where: { userId: user.id, courseId },
      select: { moodleUserId: true, fullname: true, email: true, roles: true },
    });
    const me = rows.find((r) => r.moodleUserId === user.moodleUserId);
    const teachesHere = !!me?.roles.some((r) => TEACHER_ROLE_SHORTNAMES.has(r));
    const showEmail = teachesHere || user.role === UserRole.ADMIN || user.role === UserRole.SUPERADMIN;
    return toParticipantDtos(rows, { meMoodleUserId: user.moodleUserId, showEmail, teacherRoles: TEACHER_ROLE_SHORTNAMES });
  }
}

/** Teacher names per course, from the mirrored participants' Moodle roles. */
async function teachersOf(prisma: PrismaService, userId: string): Promise<Map<string, string[]>> {
  const people = await prisma.courseParticipant.findMany({ where: { userId, roles: { hasSome: [...TEACHER_ROLE_SHORTNAMES] } }, select: { courseId: true, fullname: true } });
  const map = new Map<string, string[]>();
  // Distinct Moodle accounts can share a display name: show each name once.
  for (const p of people) {
    const names = map.get(p.courseId) ?? [];
    if (!names.includes(p.fullname)) map.set(p.courseId, [...names, p.fullname]);
  }
  return map;
}

function toCourseDto(c: Course, teachers: string[]): CourseDto {
  return {
    id: c.id,
    serverId: c.serverId,
    title: c.title,
    shortName: c.shortName,
    summary: c.summary,
    categoryName: c.categoryName,
    startDate: c.startDate?.toISOString() ?? null,
    endDate: c.endDate?.toISOString() ?? null,
    visible: c.visible,
    imageUrl: c.imageUrl,
    lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
    teachers,
  };
}
