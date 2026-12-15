import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MoodleApiError, MoodleClient } from '@mc/moodle';
import {
  ApiErrorCode,
  enrolmentWindowStatus,
  UserRole,
  type ApiErrorBody,
  type AuthUser,
  type BulkDecisionItemDto,
  type BulkDecisionResultDto,
  type CatalogueCourseDto,
  type EnrolmentRequestDto,
  type EnrolmentReviewStatus,
  type EnrolmentWindowDto,
  type EnrolmentWindowStateDto,
  type ReviewableCourseDto,
  type UpdateEnrolmentWindowRequest,
  type LoginResponse,
  type StudentSignupRequest,
  type TeacherApplicationDocumentDto,
  type TeacherApplicationDto,
  type TeacherApplicationReceiptDto,
  type TeacherApplicationRequest,
  type TeacherApplicationSummaryDto,
  type TeacherDocumentKind,
} from '@mc/types';
import type { CourseEnrolmentWindow, EnrolmentRequest, Prisma, TeacherApplication, TeacherApplicationDocument, User } from '@mc/db/central';
import { AdminService } from '../admin/admin.service.ts';
import { AuthService } from '../auth/auth.service.ts';
import { apiError } from '../common/api-error.ts';
import { APP_CONFIG } from '../config/app-config.module.ts';
import type { AppConfig } from '../config/configuration.ts';
import { TokenCipher } from '../crypto/token-cipher.ts';
import { prefetch } from '../mirror/prefetch.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { hashPassword, RegistrationFileStore, safeFilename, sniffDocumentType } from './registration-files.ts';

/** Moodle role ids (Site administration > Users > Define roles). */
const ROLE_EDITINGTEACHER = 3;
const ROLE_STUDENT = 5;
const COURSE_TEACHER_ROLES = new Set(['editingteacher', 'teacher']);
/** The catalogue (courses + members) is shared by every student for this long. */
const CATALOGUE_TTL_MS = 60_000;

export const applicationPasswordContext = (id: string) => `teacher-application:${id}`;

export interface UploadedDocument {
  kind: TeacherDocumentKind;
  originalname: string;
  buffer: Buffer;
  size: number;
}

interface CourseInfo {
  id: number;
  fullname: string;
  shortname: string;
  summary: string | null;
  categoryName: string | null;
  startDate: string | null;
  teachers: { moodleUserId: number; name: string }[];
  memberIds: Set<number>;
}

type RequestRow = EnrolmentRequest & { user: Pick<User, 'moodleUserId' | 'name' | 'username'> };
/** Per-call memo of "does the caller teach course N" (bulk decisions read Moodle once per course). */
type TeachMemo = Map<number, Promise<boolean>>;
const REQUESTER = { user: { select: { moodleUserId: true, name: true, username: true } } } as const;
const MAX_HISTORY = 200;
type ApplicationRow = TeacherApplication & { documents?: TeacherApplicationDocument[] };

/**
 * Self-registration (ADR-013).
 *  - Students create their Moodle account themselves (server token) and ask to
 *    join courses; a teacher of the course (Moodle's truth) accepts or refuses.
 *  - Teachers apply with identity documents; no Moodle account exists until a
 *    Superadmin approves. After any decision the encrypted password and the
 *    documents are deleted; the decision itself is kept.
 */
@Injectable()
export class RegistrationService {
  private readonly log = new Logger('Registration');
  private readonly files: RegistrationFileStore;
  private catalogueCache: { at: number; courses: Promise<CourseInfo[]> } | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MoodleClient) private readonly moodle: MoodleClient,
    @Inject(TokenCipher) private readonly cipher: TokenCipher,
    @Inject(AdminService) private readonly admin: AdminService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.files = new RegistrationFileStore(config.registrationFilesDir);
  }

  // ------------------------------------------------------------------ students

  async signupStudent(req: StudentSignupRequest): Promise<LoginResponse> {
    const token = await this.openToken('students');
    const username = req.username.trim().toLowerCase();
    const email = req.email.trim().toLowerCase();
    await this.assertIdentityFree(token, username, email);
    try {
      await this.moodle.adminCreateUser(token, { username, password: req.password, firstname: req.firstname.trim(), lastname: req.lastname.trim(), email });
    } catch (err) {
      throw this.creationError(err);
    }
    await this.prisma.auditLog.create({ data: { action: 'registration.student.signup', target: username } });
    // Same session as a normal login (Moodle checks the password it just stored).
    return this.auth.login(username, req.password);
  }

  // ------------------------------------------------------------------ teacher applications

  async applyTeacher(req: TeacherApplicationRequest, docs: UploadedDocument[]): Promise<TeacherApplicationReceiptDto> {
    const token = await this.openToken('teachers');
    const problems: string[] = [];
    const checked = docs.map((d) => ({ ...d, type: sniffDocumentType(d.buffer) }));
    for (const kind of ['identity', 'credential'] as const) if (!checked.some((d) => d.kind === kind)) problems.push(`${kind} is required`);
    for (const d of checked) if (!d.type) problems.push(`${d.kind} must be a PDF, JPEG or PNG file`);
    if (problems.length) throw validation(problems);

    const username = req.username.trim().toLowerCase();
    const email = req.email.trim().toLowerCase();
    await this.assertIdentityFree(token, username, email);

    const id = randomUUID();
    const stored: Prisma.TeacherApplicationDocumentCreateWithoutApplicationInput[] = [];
    try {
      for (const d of checked) {
        const storedName = await this.files.save(id, d.buffer);
        stored.push({ kind: d.kind, filename: safeFilename(d.originalname, d.type!), mimeType: d.type!, size: d.buffer.length, storedName });
      }
      const app = await this.prisma.teacherApplication.create({
        data: {
          id,
          firstname: req.firstname.trim(), lastname: req.lastname.trim(), email, phone: req.phone.trim(), username,
          institution: req.institution.trim(), subjects: req.subjects.trim(), message: req.message?.trim() || null,
          passwordEnc: this.cipher.encrypt(req.password, applicationPasswordContext(id)),
          passwordHash: await hashPassword(req.password),
          pendingUsername: username, pendingEmail: email,
          documents: { create: stored },
        },
      });
      await this.prisma.auditLog.create({ data: { action: 'registration.teacher.apply', target: username, meta: { applicationId: id } } });
      return { id: app.id, username: app.username, submittedAt: app.createdAt.toISOString() };
    } catch (err) {
      await this.files.removeAll(id).catch(() => undefined);
      if (isUniqueViolation(err)) throw conflict(String(err.meta?.target ?? '').includes('Email') ? 'email' : 'username');
      throw err;
    }
  }

  async listApplications(status: 'PENDING' | 'DECIDED'): Promise<TeacherApplicationSummaryDto[]> {
    const rows = await this.prisma.teacherApplication.findMany({
      where: status === 'PENDING' ? { status: 'PENDING' } : { status: { not: 'PENDING' } },
      orderBy: status === 'PENDING' ? { createdAt: 'asc' } : { decidedAt: 'desc' },
      take: 200,
    });
    return rows.map(toSummary);
  }

  async application(id: string): Promise<TeacherApplicationDto> {
    return toApplication(await this.findApplication(id));
  }

  async document(id: string, docId: string): Promise<{ doc: TeacherApplicationDocument; data: Buffer }> {
    const doc = await this.prisma.teacherApplicationDocument.findFirst({ where: { id: docId, applicationId: id } });
    if (!doc) throw apiError(404, ApiErrorCode.NOT_FOUND, 'Document not found');
    try {
      return { doc, data: await this.files.read(id, doc.storedName) };
    } catch {
      throw apiError(404, ApiErrorCode.NOT_FOUND, 'Document not found');
    }
  }

  async approveApplication(actor: AuthUser, id: string, courseMoodleIds: number[] = []): Promise<TeacherApplicationDto> {
    const app = await this.pendingApplication(id);
    const token = await this.admin.serverToken();
    const password = this.cipher.decrypt(app.passwordEnc!, applicationPasswordContext(app.id));
    let created: { id: number; username: string };
    try {
      created = await this.moodle.adminCreateUser(token, { username: app.username, password, firstname: app.firstname, lastname: app.lastname, email: app.email });
    } catch (err) {
      throw this.creationError(err);
    }
    // The app treats them as a teacher from the first login, before any course (roleOverride, as in S8).
    const name = `${app.firstname} ${app.lastname}`.trim();
    await this.prisma.user.upsert({
      where: { moodleUserId: created.id },
      create: { moodleUserId: created.id, username: created.username, name, email: app.email, role: UserRole.STUDENT, roleOverride: UserRole.TEACHER },
      update: { roleOverride: UserRole.TEACHER },
    });

    let warning: string | null = null;
    if (courseMoodleIds.length) {
      try {
        await this.moodle.adminEnrol(token, courseMoodleIds.map((courseid) => ({ roleid: ROLE_EDITINGTEACHER, userid: created.id, courseid })));
        await this.admin.markStale([created.id]);
        this.catalogueCache = null;
      } catch (err) {
        warning = `Account created, but assigning the courses failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const decided = await this.closeApplication(actor, app, { status: 'APPROVED', moodleUserId: created.id, passwordHash: null });
    await this.prisma.auditLog.create({
      data: { actorId: actor.id, action: 'admin.teacher_application.approve', target: app.username, meta: { applicationId: id, moodleUserId: created.id, courses: courseMoodleIds } },
    });
    return { ...toApplication(decided), warning };
  }

  async rejectApplication(actor: AuthUser, id: string, reason: string): Promise<TeacherApplicationDto> {
    const app = await this.pendingApplication(id);
    // The password hash stays, so the applicant can learn the outcome at login (REGISTRATION_REJECTED).
    const decided = await this.closeApplication(actor, app, { status: 'REJECTED', reason: reason.trim() });
    await this.prisma.auditLog.create({ data: { actorId: actor.id, action: 'admin.teacher_application.reject', target: app.username, meta: { applicationId: id } } });
    return toApplication(decided);
  }

  /** Decision: wipe the encrypted password and the documents (privacy); keep the record. */
  private async closeApplication(actor: AuthUser, app: TeacherApplication, data: Prisma.TeacherApplicationUpdateInput): Promise<ApplicationRow> {
    const now = new Date();
    const [, row] = await this.prisma.$transaction([
      this.prisma.teacherApplicationDocument.deleteMany({ where: { applicationId: app.id } }),
      this.prisma.teacherApplication.update({
        where: { id: app.id },
        data: {
          ...data,
          passwordEnc: null, pendingUsername: null, pendingEmail: null,
          decidedById: actor.id, decidedByUsername: actor.username, decidedAt: now, documentsDeletedAt: now,
        },
        include: { documents: true },
      }),
    ]);
    await this.files.removeAll(app.id).catch((err) => this.log.warn(`Could not delete the documents of ${app.id}: ${(err as Error).message}`));
    return row;
  }

  private async findApplication(id: string): Promise<ApplicationRow> {
    const app = await this.prisma.teacherApplication.findUnique({ where: { id }, include: { documents: { orderBy: { createdAt: 'asc' } } } });
    if (!app) throw apiError(404, ApiErrorCode.NOT_FOUND, 'Application not found');
    return app;
  }

  private async pendingApplication(id: string): Promise<TeacherApplication> {
    const app = await this.findApplication(id);
    if (app.status !== 'PENDING' || !app.passwordEnc) throw apiError(409, ApiErrorCode.CONFLICT, 'This application was already decided');
    return app;
  }

  // ------------------------------------------------------------------ catalogue & enrolment requests

  async catalogue(user: AuthUser): Promise<CatalogueCourseDto[]> {
    const courses = await this.courses();
    const mine = await this.prisma.enrolmentRequest.findMany({
      where: { userId: user.id }, orderBy: { createdAt: 'desc' }, include: { user: { select: { moodleUserId: true, name: true, username: true } } },
    });
    const latest = new Map<number, RequestRow>();
    for (const r of mine) if (!latest.has(r.moodleCourseId)) latest.set(r.moodleCourseId, r);
    const windows = await this.windowsByCourse();
    const now = new Date();
    return courses
      .filter((c) => !c.memberIds.has(user.moodleUserId))
      .map((c) => {
        const r = latest.get(c.id);
        return {
          moodleId: c.id, fullname: c.fullname, shortname: c.shortname, summary: c.summary, categoryName: c.categoryName,
          startDate: c.startDate, teachers: c.teachers.map((t) => t.name),
          // An accepted request whose student was removed later is history, not a status.
          request: r && r.status !== 'APPROVED' ? toRequest(r) : null,
          window: toWindowState(windows.get(c.id), now),
        };
      });
  }

  async myRequests(user: AuthUser): Promise<EnrolmentRequestDto[]> {
    const rows = await this.prisma.enrolmentRequest.findMany({
      where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 100,
      include: { user: { select: { moodleUserId: true, name: true, username: true } } },
    });
    return rows.map(toRequest);
  }

  async createRequest(user: AuthUser, moodleCourseId: number, message?: string): Promise<EnrolmentRequestDto> {
    const course = (await this.courses()).find((c) => c.id === moodleCourseId);
    if (!course) throw apiError(404, ApiErrorCode.NOT_FOUND, 'Course not found');
    if (course.memberIds.has(user.moodleUserId)) throw apiError(409, ApiErrorCode.CONFLICT, 'You are already in this course');
    // ADR-014: only inside the course's enrolment period.
    const window = await this.prisma.courseEnrolmentWindow.findUnique({ where: { moodleCourseId } });
    const status = enrolmentWindowStatus(window);
    if (status !== 'OPEN') throw httpError(403, ApiErrorCode.ENROLMENT_CLOSED, 'This course is not accepting enrolment requests now', [status]);
    try {
      const row = await this.prisma.enrolmentRequest.create({
        data: {
          userId: user.id, moodleCourseId, courseName: course.fullname, courseShortName: course.shortname,
          message: message?.trim() || null, pendingKey: `${user.id}:${moodleCourseId}`,
        },
        include: { user: { select: { moodleUserId: true, name: true, username: true } } },
      });
      await this.prisma.auditLog.create({ data: { actorId: user.id, action: 'enrolment_request.create', target: course.shortname, meta: { requestId: row.id } } });
      return toRequest(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw apiError(409, ApiErrorCode.CONFLICT, 'A request for this course is already pending');
      throw err;
    }
  }

  async cancelRequest(user: AuthUser, id: string): Promise<EnrolmentRequestDto> {
    const r = await this.prisma.enrolmentRequest.findUnique({ where: { id } });
    if (!r || r.userId !== user.id) throw apiError(404, ApiErrorCode.NOT_FOUND, 'Request not found');
    if (r.status !== 'PENDING') throw apiError(409, ApiErrorCode.CONFLICT, 'This request was already decided');
    return toRequest(await this.prisma.enrolmentRequest.update({
      where: { id }, data: { status: 'CANCELLED', pendingKey: null }, include: { user: { select: { moodleUserId: true, name: true, username: true } } },
    }));
  }

  /**
   * Requests the caller may decide (teachers: the courses they teach, per Moodle;
   * ADMIN / SUPERADMIN: every course). PENDING oldest first; DECIDED (approved or
   * refused) newest first, capped at 200.
   */
  async reviewQueue(user: AuthUser, moodleCourseId?: number, status: EnrolmentReviewStatus = 'PENDING'): Promise<EnrolmentRequestDto[]> {
    let courseFilter: Prisma.IntFilter | number | undefined = moodleCourseId;
    if (!isAdmin(user)) {
      const mine = (await this.taughtCourses(user)).map((c) => c.id).filter((id) => moodleCourseId === undefined || id === moodleCourseId);
      if (mine.length === 0) return [];
      courseFilter = { in: mine };
    }
    const rows = await this.prisma.enrolmentRequest.findMany({
      where: {
        ...(courseFilter !== undefined ? { moodleCourseId: courseFilter } : {}),
        status: status === 'PENDING' ? 'PENDING' : { in: ['APPROVED', 'REJECTED'] },
      },
      orderBy: status === 'PENDING' ? { createdAt: 'asc' } : { decidedAt: 'desc' },
      ...(status === 'DECIDED' ? { take: MAX_HISTORY } : {}),
      include: REQUESTER,
    });
    return rows.map(toRequest);
  }

  async approveRequest(user: AuthUser, id: string): Promise<EnrolmentRequestDto> {
    const r = await this.pendingRequest(user, id);
    const dto = await this.approveRow(user, r);
    this.catalogueCache = null;
    return dto;
  }

  async rejectRequest(user: AuthUser, id: string, reason?: string): Promise<EnrolmentRequestDto> {
    const r = await this.pendingRequest(user, id);
    return this.decide(user, r, 'REJECTED', reason?.trim() || null);
  }

  /**
   * Many decisions in one call (the Demandes page). Each id is checked and decided
   * on its own, like the single routes; a failure never stops the others.
   */
  async bulkDecide(user: AuthUser, action: 'APPROVE' | 'REJECT', ids: string[], reason?: string): Promise<BulkDecisionResultDto> {
    const memo: TeachMemo = new Map();
    const results: BulkDecisionItemDto[] = [];
    let approved = false;
    for (const id of [...new Set(ids)]) {
      try {
        const r = await this.pendingRequest(user, id, memo);
        const request = action === 'APPROVE' ? await this.approveRow(user, r) : await this.decide(user, r, 'REJECTED', reason?.trim() || null);
        approved ||= action === 'APPROVE';
        results.push({ id, ok: true, request, code: null, message: null });
      } catch (err) {
        const body = err instanceof HttpException ? (err.getResponse() as Partial<ApiErrorBody>) : null;
        if (!body) this.log.warn(`Bulk ${action.toLowerCase()} of ${id} failed: ${(err as Error).message}`);
        results.push({ id, ok: false, request: null, code: String(body?.code ?? ApiErrorCode.INTERNAL), message: body?.message ?? 'Unexpected error' });
      }
    }
    if (approved) this.catalogueCache = null;
    const succeeded = results.filter((r) => r.ok).length;
    return { results, succeeded, failed: results.length - succeeded };
  }

  /** Enrol as student in Moodle, then record the decision. */
  private async approveRow(user: AuthUser, r: RequestRow): Promise<EnrolmentRequestDto> {
    const token = await this.admin.serverToken();
    try {
      await this.moodle.adminEnrol(token, [{ roleid: ROLE_STUDENT, userid: r.user.moodleUserId, courseid: r.moodleCourseId }]);
    } catch (err) {
      throw this.admin.moodleError(err);
    }
    // The course appears on the student's next request (ADR-008).
    await this.admin.markStale([r.user.moodleUserId]);
    return this.decide(user, r, 'APPROVED', null);
  }

  private async decide(user: AuthUser, r: RequestRow, status: 'APPROVED' | 'REJECTED', reason: string | null) {
    const row = await this.prisma.enrolmentRequest.update({
      where: { id: r.id },
      data: { status, reason, pendingKey: null, decidedById: user.id, decidedByName: user.name, decidedAt: new Date() },
      include: { user: { select: { moodleUserId: true, name: true, username: true } } },
    });
    await this.prisma.auditLog.create({
      data: { actorId: user.id, action: status === 'APPROVED' ? 'enrolment_request.approve' : 'enrolment_request.reject', target: r.courseShortName ?? String(r.moodleCourseId), meta: { requestId: r.id, student: r.user.username } },
    });
    return toRequest(row);
  }

  /** A pending request the caller may decide. Authorisation reads Moodle now (no cache). */
  private async pendingRequest(user: AuthUser, id: string, memo?: TeachMemo): Promise<RequestRow> {
    const r = await this.prisma.enrolmentRequest.findUnique({ where: { id }, include: REQUESTER });
    if (!r) throw apiError(404, ApiErrorCode.NOT_FOUND, 'Request not found');
    await this.assertCanReview(user, r.moodleCourseId, memo);
    if (r.status !== 'PENDING') throw apiError(409, ApiErrorCode.CONFLICT, 'This request was already decided');
    return r;
  }

  /** ADMIN / SUPERADMIN, or an editingteacher / teacher of the course, read freshly from Moodle. */
  private async assertCanReview(user: AuthUser, moodleCourseId: number, memo?: TeachMemo): Promise<void> {
    if (isAdmin(user)) return;
    let teaches = memo?.get(moodleCourseId);
    if (!teaches) {
      teaches = this.teachesNow(user, moodleCourseId);
      memo?.set(moodleCourseId, teaches);
    }
    if (!(await teaches)) throw apiError(403, ApiErrorCode.FORBIDDEN, 'Only a teacher of this course can decide');
  }

  private async teachesNow(user: AuthUser, moodleCourseId: number): Promise<boolean> {
    const token = await this.admin.serverToken();
    try {
      const { data } = await this.moodle.getEnrolledUsers(token, moodleCourseId);
      return data.some((u) => u.id === user.moodleUserId && (u.roles ?? []).some((x) => COURSE_TEACHER_ROLES.has(x.shortname)));
    } catch (err) {
      throw this.admin.moodleError(err);
    }
  }

  /** Visible courses the caller teaches (cached course list, like the catalogue). */
  private async taughtCourses(user: AuthUser): Promise<CourseInfo[]> {
    return (await this.courses()).filter((c) => c.teachers.some((t) => t.moodleUserId === user.moodleUserId));
  }

  // ------------------------------------------------------------------ enrolment periods (ADR-014)

  /** Courses the caller may review, with their period and pending count (the Demandes page). */
  async reviewableCourses(user: AuthUser): Promise<ReviewableCourseDto[]> {
    const courses = isAdmin(user) ? await this.courses() : await this.taughtCourses(user);
    if (courses.length === 0) return [];
    const ids = courses.map((c) => c.id);
    const [windows, counts] = await Promise.all([
      this.windowsByCourse(ids),
      this.prisma.enrolmentRequest.groupBy({ by: ['moodleCourseId'], where: { status: 'PENDING', moodleCourseId: { in: ids } }, _count: { _all: true } }),
    ]);
    const pending = new Map(counts.map((c) => [c.moodleCourseId, c._count._all]));
    const now = new Date();
    return courses.map((c) => ({
      moodleCourseId: c.id, fullname: c.fullname, shortname: c.shortname,
      pending: pending.get(c.id) ?? 0,
      window: toWindow(c.id, windows.get(c.id), now),
    }));
  }

  async getWindow(user: AuthUser, moodleCourseId: number): Promise<EnrolmentWindowDto> {
    await this.assertCanManageWindow(user, moodleCourseId);
    const w = await this.prisma.courseEnrolmentWindow.findUnique({ where: { moodleCourseId } });
    return toWindow(moodleCourseId, w, new Date());
  }

  /**
   * Set when a course accepts requests. Requests already sent are not touched:
   * they stay reviewable after the period ends (ADR-014).
   */
  async updateWindow(user: AuthUser, moodleCourseId: number, req: UpdateEnrolmentWindowRequest): Promise<EnrolmentWindowDto> {
    const opensAt = req.opensAt ? new Date(req.opensAt) : null;
    const closesAt = req.closesAt ? new Date(req.closesAt) : null;
    if (opensAt && closesAt && closesAt.getTime() <= opensAt.getTime()) throw validation(['closesAt must be after opensAt']);
    await this.assertCanManageWindow(user, moodleCourseId);
    const data = { open: req.open, opensAt, closesAt, updatedById: user.id, updatedByName: user.name };
    const w = await this.prisma.courseEnrolmentWindow.upsert({ where: { moodleCourseId }, create: { moodleCourseId, ...data }, update: data });
    await this.prisma.auditLog.create({
      data: {
        actorId: user.id, action: 'enrolment_window.update', target: String(moodleCourseId),
        meta: { open: req.open, opensAt: opensAt?.toISOString() ?? null, closesAt: closesAt?.toISOString() ?? null },
      },
    });
    return toWindow(moodleCourseId, w, new Date());
  }

  /** Same rights as deciding requests; admins get a 404 for a course that is not (or no longer) visible. */
  private async assertCanManageWindow(user: AuthUser, moodleCourseId: number): Promise<void> {
    if (isAdmin(user)) {
      if (!(await this.courses()).some((c) => c.id === moodleCourseId)) throw apiError(404, ApiErrorCode.NOT_FOUND, 'Course not found');
      return;
    }
    if (!(await this.teachesNow(user, moodleCourseId))) throw apiError(403, ApiErrorCode.FORBIDDEN, 'Only a teacher of this course can change its enrolment period');
  }

  private async windowsByCourse(ids?: number[]): Promise<Map<number, CourseEnrolmentWindow>> {
    const rows = await this.prisma.courseEnrolmentWindow.findMany(ids ? { where: { moodleCourseId: { in: ids } } } : undefined);
    return new Map(rows.map((w) => [w.moodleCourseId, w]));
  }

  /** Visible Moodle courses with their teachers and member ids (server token, cached briefly). */
  private courses(): Promise<CourseInfo[]> {
    if (this.catalogueCache && Date.now() - this.catalogueCache.at < CATALOGUE_TTL_MS) return this.catalogueCache.courses;
    const courses = this.loadCourses();
    this.catalogueCache = { at: Date.now(), courses };
    courses.catch(() => {
      if (this.catalogueCache?.courses === courses) this.catalogueCache = null;
    });
    return courses;
  }

  private async loadCourses(): Promise<CourseInfo[]> {
    const token = await this.admin.serverToken();
    try {
      const [all, categories] = await Promise.all([this.moodle.adminGetCourses(token), this.moodle.adminGetCategories(token).catch(() => [])]);
      const visible = all.filter((c) => c.visible !== 0);
      const catName = new Map(categories.map((c) => [c.id, c.name.replace(/<[^>]*>/g, '').trim()]));
      const pending = prefetch(visible.map((c) => c.id), (id) => this.moodle.getEnrolledUsers(token, id).then((r) => r.data), 4);
      const out: CourseInfo[] = [];
      for (const c of visible) {
        const members = await pending.get(c.id)!.catch(() => null);
        if (!members) continue; // can't tell who is in it: don't offer it
        out.push({
          id: c.id, fullname: c.fullname, shortname: c.shortname,
          summary: c.summary?.trim() ? c.summary : null,
          categoryName: catName.get(c.categoryid) ?? null,
          startDate: c.startdate ? new Date(c.startdate * 1000).toISOString() : null,
          teachers: members.filter((u) => (u.roles ?? []).some((r) => COURSE_TEACHER_ROLES.has(r.shortname))).map((u) => ({ moodleUserId: u.id, name: u.fullname })),
          memberIds: new Set(members.map((u) => u.id)),
        });
      }
      return out.sort((a, b) => a.fullname.localeCompare(b.fullname, 'fr'));
    } catch (err) {
      throw this.admin.moodleError(err);
    }
  }

  // ------------------------------------------------------------------ helpers

  /** The switch is on and the server token is set; returns the token. */
  private async openToken(kind: 'students' | 'teachers'): Promise<string> {
    const c = await this.admin.config();
    const open = kind === 'students' ? c.studentSignupOpen !== false : c.teacherApplicationsOpen !== false;
    if (!open || !c.serverTokenSet) {
      throw apiError(403, ApiErrorCode.REGISTRATION_CLOSED, kind === 'students' ? 'Student sign-up is closed' : 'Teacher applications are closed');
    }
    return this.admin.serverToken();
  }

  /** Username and e-mail unused in Moodle, in the app and in pending teacher applications. */
  private async assertIdentityFree(token: string, username: string, email: string): Promise<void> {
    const [pendingUser, pendingMail, appUser] = await Promise.all([
      this.prisma.teacherApplication.findUnique({ where: { pendingUsername: username }, select: { id: true } }),
      this.prisma.teacherApplication.findUnique({ where: { pendingEmail: email }, select: { id: true } }),
      this.prisma.user.findUnique({ where: { username }, select: { id: true } }),
    ]);
    if (pendingUser || appUser) throw conflict('username');
    if (pendingMail) throw conflict('email');
    try {
      const [byName, byMail] = await Promise.all([
        this.moodle.adminGetUsersByField(token, 'username', [username]),
        this.moodle.adminGetUsersByField(token, 'email', [email]),
      ]);
      if (byName.length) throw conflict('username');
      if (byMail.length) throw conflict('email');
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw this.admin.moodleError(err);
    }
  }

  /** Moodle refused to create the account: a taken name or a password its policy rejects become form errors. */
  private creationError(err: unknown) {
    if (err instanceof MoodleApiError) {
      if (/username/i.test(err.message) && /exist|taken|already/i.test(err.message)) return conflict('username');
      if (/email/i.test(err.message) && /exist|taken|already/i.test(err.message)) return conflict('email');
      if (/password/i.test(err.message) || err.errorcode === 'invalidpassword') return validation(['password does not meet the Moodle password policy']);
    }
    return this.admin.moodleError(err);
  }
}

function isAdmin(u: AuthUser) {
  return u.role === UserRole.ADMIN || u.role === UserRole.SUPERADMIN;
}

function httpError(status: number, code: ApiErrorCode, message: string, details?: string[]) {
  const body: ApiErrorBody = { statusCode: status, code, message, ...(details ? { details } : {}) };
  return new HttpException(body, status);
}

/** 409 with the field in `details`, so forms can point at it. */
function conflict(field: 'username' | 'email') {
  return httpError(409, ApiErrorCode.CONFLICT, field === 'username' ? 'This username is already used' : 'This e-mail address is already used', [field]);
}

function validation(details: string[]) {
  return httpError(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid request', details);
}

function isUniqueViolation(err: unknown): err is { code: string; meta?: { target?: unknown } } {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

function toRequest(r: RequestRow): EnrolmentRequestDto {
  return {
    id: r.id, moodleCourseId: r.moodleCourseId, courseName: r.courseName, courseShortName: r.courseShortName,
    requester: { moodleUserId: r.user.moodleUserId, name: r.user.name, username: r.user.username },
    message: r.message, status: r.status, decidedBy: r.decidedByName, decidedAt: r.decidedAt?.toISOString() ?? null,
    reason: r.reason, createdAt: r.createdAt.toISOString(),
  };
}

function toWindowState(w: CourseEnrolmentWindow | null | undefined, now: Date): EnrolmentWindowStateDto {
  const status = enrolmentWindowStatus(w, now);
  return { status, accepting: status === 'OPEN', opensAt: w?.opensAt?.toISOString() ?? null, closesAt: w?.closesAt?.toISOString() ?? null };
}

function toWindow(moodleCourseId: number, w: CourseEnrolmentWindow | null | undefined, now: Date): EnrolmentWindowDto {
  return {
    moodleCourseId, open: w?.open ?? true, ...toWindowState(w, now),
    updatedBy: w?.updatedByName ?? null, updatedAt: w?.updatedAt.toISOString() ?? null,
  };
}

function toSummary(a: TeacherApplication): TeacherApplicationSummaryDto {
  return {
    id: a.id, status: a.status, firstname: a.firstname, lastname: a.lastname, email: a.email, username: a.username,
    institution: a.institution, createdAt: a.createdAt.toISOString(), decidedAt: a.decidedAt?.toISOString() ?? null, decidedBy: a.decidedByUsername,
  };
}

function toApplication(a: ApplicationRow): TeacherApplicationDto {
  return {
    ...toSummary(a),
    phone: a.phone, subjects: a.subjects, message: a.message, reason: a.reason, moodleUserId: a.moodleUserId,
    documents: (a.documents ?? []).map((d): TeacherApplicationDocumentDto => ({ id: d.id, kind: d.kind as TeacherDocumentKind, filename: d.filename, mimeType: d.mimeType, size: d.size })),
    documentsDeletedAt: a.documentsDeletedAt?.toISOString() ?? null,
  };
}

