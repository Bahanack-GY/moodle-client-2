import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { MoodleApiError, MoodleClient, MoodleUnreachableError } from '@mc/moodle';
import {
  ApiErrorCode,
  UserRole,
  type AdminCategoryDto,
  type AdminCourseDto,
  type CourseMemberDto,
  type CreateCourseRequest,
  type CreateCourseResponse,
  type EnrolMembersRequest,
  type MoodlePersonDto,
  type AdminDeviceDto,
  type AdminOverviewDto,
  type AdminUserDto,
  type AuditEntryDto,
  type AuthUser,
  type CreateMoodleUserRequest,
  type CreateMoodleUserResponse,
  type PublicConfigDto,
  type ServerConfigDto,
  type UpdateServerConfigRequest,
} from '@mc/types';
import type { User } from '@mc/db/central';
import { apiError } from '../common/api-error.ts';
import { TokenCipher } from '../crypto/token-cipher.ts';
import { effectiveRole } from '../auth/auth-user.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { prefetch } from '../mirror/prefetch.ts';

const stripTags = (s: string) => s.replace(/<[^>]*>/g, '').trim();
/** Who counts as a course's teacher in the admin console (not managers / course creators). */
const COURSE_TEACHER_ROLES = new Set(['editingteacher', 'teacher']);

const SERVER_TOKEN_CONTEXT = 'moodle-server-token';
/** Moodle's standard role ids (Site administration > Users > Define roles). */
const MOODLE_ROLE_ID: Partial<Record<UserRole, number>> = {
  [UserRole.TEACHER]: 3, // editingteacher
  [UserRole.STUDENT]: 5, // student
};

/**
 * Superadmin console (M2, S8). ADMIN can supervise (read), SUPERADMIN can act.
 * Moodle-side actions use the "server token" (M6): a token for the restricted
 * moodle_client_admin service, set here by the Superadmin.
 */
@Injectable()
export class AdminService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MoodleClient) private readonly moodle: MoodleClient,
    @Inject(TokenCipher) private readonly cipher: TokenCipher,
  ) {}

  // ------------------------------------------------------------------ supervision (ADMIN)

  async overview(actor?: AuthUser): Promise<AdminOverviewDto> {
    const users = await this.prisma.user.findMany({ select: { role: true, roleOverride: true } });
    const usersByRole = { STUDENT: 0, TEACHER: 0, ADMIN: 0, SUPERADMIN: 0 } as Record<UserRole, number>;
    for (const u of users) usersByRole[effectiveRole(u)] += 1;
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [devices, syncs, config, pendingTeacherApplications] = await Promise.all([
      this.prisma.deviceSession.count({ where: { revokedAt: null } }),
      this.prisma.deviceSession.count({ where: { revokedAt: null, lastUsedAt: { gte: since } } }),
      this.config(),
      // KYC data is SUPERADMIN-only (ADR-013): ADMIN doesn't even get the count.
      actor?.role === UserRole.SUPERADMIN ? this.prisma.teacherApplication.count({ where: { status: 'PENDING' } }) : Promise.resolve(null),
    ]);
    return { usersByRole, devices, syncsLast24h: syncs, serverTokenSet: config.serverTokenSet, pendingTeacherApplications };
  }

  async users(): Promise<AdminUserDto[]> {
    const rows = await this.prisma.user.findMany({
      include: { _count: { select: { devices: { where: { revokedAt: null } } } } },
      orderBy: [{ name: 'asc' }],
    });
    return rows.map((u) => toAdminUser(u, u._count.devices));
  }

  async audit(limit = 200): Promise<AuditEntryDto[]> {
    const rows = await this.prisma.auditLog.findMany({ include: { actor: { select: { username: true } } }, orderBy: { createdAt: 'desc' }, take: limit });
    return rows.map((a) => ({ id: a.id, actor: a.actor?.username ?? null, action: a.action, target: a.target, createdAt: a.createdAt.toISOString() }));
  }

  async devices(): Promise<AdminDeviceDto[]> {
    const rows = await this.prisma.deviceSession.findMany({
      where: { revokedAt: null },
      include: { user: { select: { username: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((d) => ({ id: d.id, name: d.name, username: d.user.username, createdAt: d.createdAt.toISOString(), lastUsedAt: d.lastUsedAt?.toISOString() ?? null }));
  }

  async courses(): Promise<AdminCourseDto[]> {
    const token = await this.serverToken();
    try {
      const courses = await this.moodle.adminGetCourses(token);
      // Teachers + student count per course: one Moodle call each, 4 at a time.
      const pending = prefetch(courses.map((c) => c.id), (id) => this.membersOf(token, id), 4);
      const members = new Map<number, CourseMemberDto[]>();
      // A course whose members can't be read still lists (empty teachers).
      await Promise.all([...pending].map(([id, p]) => p.then((m) => members.set(id, m), () => undefined)));
      return courses.map((c) => {
        const list = members.get(c.id) ?? [];
        return {
          moodleId: c.id, fullname: c.fullname, shortname: c.shortname, categoryId: c.categoryid ?? null,
          visible: c.visible !== 0, startDate: c.startdate ? new Date(c.startdate * 1000).toISOString() : null,
          teachers: list.filter((x) => x.role === 'TEACHER').map((x) => x.name),
          studentCount: list.filter((x) => x.role === 'STUDENT').length,
        };
      });
    } catch (err) {
      throw this.moodleError(err);
    }
  }

  async categories(): Promise<AdminCategoryDto[]> {
    const token = await this.serverToken();
    try {
      const cats = await this.moodle.adminGetCategories(token);
      return cats.sort((a, b) => a.sortorder - b.sortorder).map((c) => ({ id: c.id, name: stripTags(c.name) }));
    } catch (err) {
      throw this.moodleError(err);
    }
  }

  async courseMembers(courseId: number): Promise<CourseMemberDto[]> {
    const token = await this.serverToken();
    try {
      return await this.membersOf(token, courseId);
    } catch (err) {
      throw this.moodleError(err);
    }
  }

  /** People search for the enrolment pickers (whole Moodle site, not only app users). */
  async searchPeople(query: string): Promise<MoodlePersonDto[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const token = await this.serverToken();
    try {
      const users = await this.moodle.adminSearchUsers(token, q);
      return users
        .map((u) => ({ moodleUserId: u.id, name: u.fullname || `${u.firstname} ${u.lastname}`.trim(), username: u.username, email: u.email ?? null }))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
        .slice(0, 30);
    } catch (err) {
      throw this.moodleError(err);
    }
  }

  private async membersOf(token: string, courseId: number): Promise<CourseMemberDto[]> {
    const { data } = await this.moodle.getEnrolledUsers(token, courseId);
    const out: CourseMemberDto[] = [];
    for (const u of data) {
      const shortnames = (u.roles ?? []).map((r) => r.shortname);
      const role = shortnames.some((s) => COURSE_TEACHER_ROLES.has(s)) ? 'TEACHER' : shortnames.includes('student') ? 'STUDENT' : null;
      if (role) out.push({ moodleUserId: u.id, name: u.fullname, email: u.email ?? null, role });
    }
    return out.sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, 'fr') : a.role === 'TEACHER' ? -1 : 1));
  }

  // ------------------------------------------------------------------ actions (SUPERADMIN)

  async setRole(actor: AuthUser, userId: string, role: UserRole | null): Promise<AdminUserDto> {
    const target = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new NotFoundException('User not found');
    const newRole = role ?? (target.role as UserRole);
    if (target.id === actor.id && newRole !== UserRole.SUPERADMIN) {
      throw new ForbiddenException('You cannot remove your own Superadmin role');
    }
    if (effectiveRole(target) === UserRole.SUPERADMIN && newRole !== UserRole.SUPERADMIN) {
      const superadmins = (await this.prisma.user.findMany({ select: { role: true, roleOverride: true } })).filter(
        (u) => effectiveRole(u) === UserRole.SUPERADMIN,
      ).length;
      if (superadmins <= 1) throw new ConflictException('There must always be at least one Superadmin');
    }
    const updated = await this.prisma.user.update({ where: { id: userId }, data: { roleOverride: role } });
    await this.audit_(actor, 'admin.role.set', updated.username, { role });
    return toAdminUser(updated, await this.prisma.deviceSession.count({ where: { userId, revokedAt: null } }));
  }

  /**
   * S8: create a Moodle account (e.g. a teacher), give it an app role, optionally enrol it.
   * Two Moodle steps: the app record is written right after the account exists,
   * so a failed enrolment can't leave a Moodle account the app doesn't know about.
   */
  async createMoodleUser(actor: AuthUser, req: CreateMoodleUserRequest): Promise<CreateMoodleUserResponse> {
    const token = await this.serverToken();
    const existing = await this.prisma.user.findUnique({ where: { username: req.username } });
    if (existing) throw new ConflictException('This username already exists');

    let created: { id: number; username: string };
    try {
      created = await this.moodle.adminCreateUser(token, {
        username: req.username, password: req.password, firstname: req.firstname, lastname: req.lastname, email: req.email,
      });
    } catch (err) {
      throw this.moodleError(err);
    }

    // Pre-create the app account so the role applies from the first login.
    const user = await this.prisma.user.create({
      data: {
        moodleUserId: created.id,
        username: created.username,
        name: `${req.firstname} ${req.lastname}`.trim(),
        role: UserRole.STUDENT,
        roleOverride: req.role,
      },
    });
    await this.audit_(actor, 'admin.moodle_user.create', user.username, { role: req.role });

    let warning: string | null = null;
    if (req.enrolInMoodleCourseIds?.length) {
      const moodleRole = MOODLE_ROLE_ID[req.role === UserRole.STUDENT ? UserRole.STUDENT : UserRole.TEACHER]!;
      try {
        await this.moodle.adminEnrol(token, req.enrolInMoodleCourseIds.map((courseid) => ({ roleid: moodleRole, userid: created.id, courseid })));
        await this.audit_(actor, 'admin.moodle_user.enrol', user.username, { courses: req.enrolInMoodleCourseIds });
      } catch (err) {
        warning = `Account created, but course enrolment failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    return { user: toAdminUser(user, 0), warning };
  }

  /**
   * A teacher creates their own course (ADR-012, amended): same Moodle calls as the
   * Superadmin, and the teacher is its teacher. Picking other teachers stays an admin action.
   */
  async createOwnCourse(actor: AuthUser, req: CreateCourseRequest): Promise<CreateCourseResponse> {
    if (!actor.moodleUserId) throw new BadRequestException('This account has no Moodle user');
    // enrol() marks the teacher's mirror stale, so the course shows up on their next request (ADR-008).
    return this.createCourse(actor, { ...req, teacherMoodleUserIds: [actor.moodleUserId] }, 'teacher.course.create');
  }

  /** Create a Moodle course, then (optionally) assign its teachers. */
  async createCourse(actor: AuthUser, req: CreateCourseRequest, auditAction = 'admin.course.create'): Promise<CreateCourseResponse> {
    const token = await this.serverToken();
    const start = req.startDate ? new Date(req.startDate) : new Date();
    let created: { id: number; shortname: string };
    try {
      created = await this.moodle.adminCreateCourse(token, {
        fullname: req.fullname.trim(), shortname: req.shortname.trim(), categoryid: req.categoryId,
        startdate: Math.floor(start.getTime() / 1000),
      });
    } catch (err) {
      if (err instanceof MoodleApiError && /short ?name/i.test(err.message)) throw new ConflictException('This short name is already used by another course');
      throw this.moodleError(err);
    }
    await this.audit_(actor, auditAction, created.shortname, { moodleId: created.id });

    let warning: string | null = null;
    let teachers: string[] = [];
    if (req.teacherMoodleUserIds?.length) {
      try {
        await this.enrol(actor, created.id, { moodleUserIds: req.teacherMoodleUserIds, role: 'TEACHER' });
        teachers = (await this.membersOf(token, created.id)).filter((m) => m.role === 'TEACHER').map((m) => m.name);
      } catch (err) {
        warning = `Course created, but assigning its teachers failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    return {
      course: {
        moodleId: created.id, fullname: req.fullname.trim(), shortname: created.shortname, categoryId: req.categoryId,
        visible: true, startDate: start.toISOString(), teachers, studentCount: 0,
      },
      warning,
    };
  }

  /** Enrol people in a course as teachers or students (Moodle manual enrolment). */
  async enrol(actor: AuthUser, courseId: number, req: EnrolMembersRequest): Promise<CourseMemberDto[]> {
    const token = await this.serverToken();
    const roleid = MOODLE_ROLE_ID[req.role === 'TEACHER' ? UserRole.TEACHER : UserRole.STUDENT]!;
    try {
      await this.moodle.adminEnrol(token, req.moodleUserIds.map((userid) => ({ roleid, userid, courseid: courseId })));
    } catch (err) {
      throw this.moodleError(err);
    }
    await this.markStale(req.moodleUserIds);
    await this.audit_(actor, req.role === 'TEACHER' ? 'admin.course.teacher.add' : 'admin.course.student.add', String(courseId), { users: req.moodleUserIds });
    return this.courseMembers(courseId);
  }

  async unenrol(actor: AuthUser, courseId: number, moodleUserId: number): Promise<void> {
    const token = await this.serverToken();
    try {
      await this.moodle.adminUnenrol(token, [{ userid: moodleUserId, courseid: courseId }]);
    } catch (err) {
      throw this.moodleError(err);
    }
    await this.markStale([moodleUserId]);
    await this.audit_(actor, 'admin.course.member.remove', String(courseId), { user: moodleUserId });
  }

  /** The person's mirror refreshes on their next request (ADR-008): the new course shows up at once. */
  async markStale(moodleUserIds: number[]) {
    await this.prisma.user.updateMany({ where: { moodleUserId: { in: moodleUserIds }, lastMirroredAt: { not: null } }, data: { lastMirroredAt: new Date(0) } });
  }

  async revokeDevice(actor: AuthUser, deviceId: string): Promise<void> {
    const res = await this.prisma.deviceSession.updateMany({ where: { id: deviceId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!res.count) throw new NotFoundException('Device not found');
    await this.audit_(actor, 'admin.device.revoke', deviceId);
  }

  // ------------------------------------------------------------------ configuration

  async config(): Promise<ServerConfigDto> {
    const c = await this.prisma.serverConfig.findUnique({ where: { id: 'singleton' } });
    return {
      autoSyncIntervalSec: c?.autoSyncIntervalSec ?? 300,
      announcement: c?.announcement ?? null,
      serverTokenSet: !!c?.moodleAdminTokenEnc,
      serverTokenUsername: c?.moodleAdminUsername ?? null,
      serverTokenSetAt: c?.moodleAdminTokenSetAt?.toISOString() ?? null,
      studentSignupOpen: c?.studentSignupOpen ?? true,
      teacherApplicationsOpen: c?.teacherApplicationsOpen ?? true,
    };
  }

  async publicConfig(): Promise<PublicConfigDto> {
    const c = await this.config();
    return {
      announcement: c.announcement,
      autoSyncIntervalSec: c.autoSyncIntervalSec,
      // Sign-up creates Moodle accounts with the server token: without it, nothing is offered (ADR-013).
      registration: { students: c.serverTokenSet && c.studentSignupOpen !== false, teachers: c.serverTokenSet && c.teacherApplicationsOpen !== false },
    };
  }

  async updateConfig(actor: AuthUser, req: UpdateServerConfigRequest): Promise<ServerConfigDto> {
    const data = {
      ...(req.autoSyncIntervalSec !== undefined ? { autoSyncIntervalSec: req.autoSyncIntervalSec } : {}),
      ...(req.announcement !== undefined ? { announcement: req.announcement?.trim() || null } : {}),
      ...(req.studentSignupOpen !== undefined ? { studentSignupOpen: req.studentSignupOpen } : {}),
      ...(req.teacherApplicationsOpen !== undefined ? { teacherApplicationsOpen: req.teacherApplicationsOpen } : {}),
      updatedBy: actor.id,
    };
    await this.prisma.serverConfig.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
    await this.audit_(actor, 'admin.config.update', null, req as Record<string, unknown>);
    return this.config();
  }

  /** M6 "token du serveur": verify it belongs to a Moodle site admin, then store it encrypted. */
  async setServerToken(actor: AuthUser, token: string): Promise<ServerConfigDto> {
    let info;
    try {
      ({ data: info } = await this.moodle.getSiteInfo(token));
    } catch (err) {
      if (err instanceof MoodleApiError && err.isTokenError) throw new BadRequestException('Moodle rejected this token');
      throw this.moodleError(err);
    }
    if (!info.userissiteadmin) throw new BadRequestException('This token does not belong to a Moodle site administrator');
    const data = {
      moodleAdminTokenEnc: this.cipher.encrypt(token, SERVER_TOKEN_CONTEXT),
      moodleAdminTokenSetAt: new Date(),
      moodleAdminUsername: info.username,
      updatedBy: actor.id,
    };
    await this.prisma.serverConfig.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
    await this.audit_(actor, 'admin.server_token.set', info.username);
    return this.config();
  }

  // ------------------------------------------------------------------ helpers

  /** The Moodle server token (M6). Also used by self-registration (ADR-013). */
  async serverToken(): Promise<string> {
    const c = await this.prisma.serverConfig.findUnique({ where: { id: 'singleton' } });
    if (!c?.moodleAdminTokenEnc) {
      throw apiError(409, ApiErrorCode.MOODLE_ERROR, 'The Moodle server token is not configured (Administration > Configuration)');
    }
    return this.cipher.decrypt(c.moodleAdminTokenEnc, SERVER_TOKEN_CONTEXT);
  }

  moodleError(err: unknown) {
    if (err instanceof MoodleUnreachableError) return apiError(503, ApiErrorCode.MOODLE_UNREACHABLE, 'Moodle is unreachable, try again later');
    if (err instanceof MoodleApiError) {
      if (err.isTokenError) return apiError(409, ApiErrorCode.MOODLE_ERROR, 'The Moodle server token was rejected: set a new one');
      return apiError(422, ApiErrorCode.MOODLE_ERROR, `Moodle refused: ${err.message}`);
    }
    return err;
  }

  private async audit_(actor: AuthUser, action: string, target: string | null, meta?: Record<string, unknown>) {
    await this.prisma.auditLog.create({ data: { actorId: actor.id, action, target, ...(meta ? { meta: meta as object } : {}) } });
  }
}

function toAdminUser(u: User, devices: number): AdminUserDto {
  return {
    id: u.id, moodleUserId: u.moodleUserId, username: u.username, name: u.name,
    role: effectiveRole(u), detectedRole: u.role as UserRole, roleOverridden: u.roleOverride !== null,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null, moodleTokenExpired: u.moodleTokenExpired, devices,
  };
}
