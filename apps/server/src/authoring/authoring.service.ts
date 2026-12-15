import { BadRequestException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { MoodleApiError, TEACHER_ROLE_SHORTNAMES } from '@mc/moodle';
import {
  ApiErrorCode,
  UserRole,
  assignmentIssues,
  plainToHtml,
  quizDraftProblems,
  quizIssues,
  type ApiErrorBody,
  type AssignmentEditorDto,
  type AuthUser,
  type AuthoringResultDto,
  type AuthoringStatusDto,
  type CreateContentRequest,
  type QuizEditorDto,
} from '@mc/types';
import type { Course } from '@mc/db/central';
import { apiError, causeOf } from '../common/api-error.ts';
import { MoodleGateway, type MoodleSession } from '../moodle/moodle-gateway.service.ts';
import { MoodleMirrorService } from '../mirror/moodle-mirror.service.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { fromMoodleAssign, readAssignmentDraft, toMoodleAssign } from './assign-mapping.ts';
import { fromMoodleQuiz, readQuizDraft, toMoodleQuiz } from './quiz-mapping.ts';

export interface UploadedContentFile {
  filename: string;
  mimeType: string | null;
  data: Uint8Array;
}

const PLUGIN_PROBE = 'local_mcauthoring_save_quiz';

/**
 * Teacher authoring (ADR-011). Online only: every call goes to Moodle with the
 * teacher's own token through the local_mcauthoring plugin, so Moodle checks
 * the teacher's capabilities too. Afterwards the teacher's mirror is refreshed
 * (they see the change at once) and the course's other participants are marked
 * stale (web: next read; desktop: next sync).
 */
@Injectable()
export class AuthoringService {
  private readonly log = new Logger(AuthoringService.name);
  private pluginSeen: { at: number; available: boolean } | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MoodleGateway) private readonly moodle: MoodleGateway,
    @Inject(MoodleMirrorService) private readonly mirror: MoodleMirrorService,
  ) {}

  /** Is the plugin installed (and in the service the app's tokens use)? Cached for a minute. */
  async status(user: AuthUser): Promise<AuthoringStatusDto> {
    if (this.pluginSeen && Date.now() - this.pluginSeen.at < 60_000) return { available: this.pluginSeen.available };
    const info = await this.moodle.run(user.id, (s) => s.client.getSiteInfo(s.token));
    const available = (info.data.functions ?? []).some((f) => f.name === PLUGIN_PROBE);
    this.pluginSeen = { at: Date.now(), available };
    return { available };
  }

  // ------------------------------------------------------------------ sections

  async addSection(user: AuthUser, courseId: string, name: string): Promise<AuthoringResultDto> {
    const course = await this.teachingCourse(user, courseId);
    const r = await this.write(user, (s) => s.client.authoringAddSection(s.token, course.serverId!, requireText(name, 'name', 255)));
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: r.data.sectionid };
  }

  async renameSection(user: AuthUser, sectionId: string, name: string): Promise<AuthoringResultDto> {
    const section = await this.prisma.section.findFirst({ where: { id: sectionId, userId: user.id } });
    if (!section?.serverId) throw new NotFoundException('Section not found');
    const course = await this.teachingCourse(user, section.courseId);
    await this.write(user, (s) => s.client.authoringRenameSection(s.token, section.serverId!, requireText(name, 'name', 255)));
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: section.serverId };
  }

  /** Delete a section and its content (never the general section 0). */
  async deleteSection(user: AuthUser, sectionId: string): Promise<AuthoringResultDto> {
    const section = await this.prisma.section.findFirst({ where: { id: sectionId, userId: user.id } });
    if (!section?.serverId) throw new NotFoundException('Section not found');
    const course = await this.teachingCourse(user, section.courseId);
    if (section.sectionIndex === 0) throw validation(['the general section cannot be deleted']);
    await this.write(user, (s) => s.client.authoringDeleteSection(s.token, section.serverId!));
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: section.serverId };
  }

  // ------------------------------------------------------------------ content

  async addContent(user: AuthUser, courseId: string, body: Partial<CreateContentRequest>): Promise<AuthoringResultDto> {
    const course = await this.teachingCourse(user, courseId);
    const sectionNum = await this.sectionNumber(user, course, body.sectionId);
    const visible = body.visible !== false;
    let params: Parameters<MoodleSession['client']['authoringAddModule']>[1];
    switch (body.type) {
      case 'page':
        params = { courseid: course.serverId!, section: sectionNum, modname: 'page', visible, name: requireText(body.name, 'name', 255), content: plainToHtml(requireText(body.content, 'content', 200_000)) };
        break;
      case 'url': {
        const url = requireText(body.url, 'url', 2000);
        if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(url)) throw validation(['url must be an http(s) address']);
        params = { courseid: course.serverId!, section: sectionNum, modname: 'url', visible, name: requireText(body.name, 'name', 255), externalurl: url };
        break;
      }
      case 'label':
        params = { courseid: course.serverId!, section: sectionNum, modname: 'label', visible, intro: plainToHtml(requireText(body.content, 'content', 20_000)) };
        break;
      default:
        throw validation(['type must be page, url or label']);
    }
    const r = await this.write(user, (s) => s.client.authoringAddModule(s.token, params));
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: r.data.cmid };
  }

  /** One file resource per uploaded file (name = the given title for a single file, else the file name). */
  async addFiles(user: AuthUser, courseId: string, sectionId: string | undefined, name: string | undefined, files: UploadedContentFile[]): Promise<AuthoringResultDto> {
    const course = await this.teachingCourse(user, courseId);
    const sectionNum = await this.sectionNumber(user, course, sectionId);
    if (!files.length) throw validation(['at least one file is required (multipart field "files")']);
    let last = 0;
    for (const f of files) {
      const title = files.length === 1 && name?.trim() ? name.trim().slice(0, 255) : f.filename.replace(/\.[^.]+$/, '') || f.filename;
      const r = await this.write(user, async (s) => {
        const draft = await s.client.uploadDraftFiles(s.token, [f]);
        return s.client.authoringAddModule(s.token, { courseid: course.serverId!, section: sectionNum, modname: 'resource', name: title, draftitemid: draft });
      });
      last = r.data.cmid;
    }
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: last };
  }

  async updateModule(user: AuthUser, moduleId: string, change: { name?: unknown; visible?: unknown }): Promise<AuthoringResultDto> {
    const { module, course } = await this.teachingModule(user, moduleId);
    const name = change.name === undefined ? undefined : requireText(change.name, 'name', 255);
    const visible = typeof change.visible === 'boolean' ? change.visible : undefined;
    if (name === undefined && visible === undefined) throw validation(['name or visible is required']);
    await this.write(user, (s) => s.client.authoringUpdateModule(s.token, module.serverId!, { name, visible }));
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: module.serverId! };
  }

  async deleteModule(user: AuthUser, moduleId: string): Promise<AuthoringResultDto> {
    const { module, course } = await this.teachingModule(user, moduleId);
    await this.write(user, (s) => s.client.authoringDeleteModule(s.token, module.serverId!));
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: module.serverId! };
  }

  // ------------------------------------------------------------------ quizzes

  async createQuiz(user: AuthUser, courseId: string, body: unknown): Promise<AuthoringResultDto> {
    const course = await this.teachingCourse(user, courseId);
    const draft = readQuizDraft(body);
    const problems = quizDraftProblems(draft);
    if (problems.length) throw validation(problems);
    const sectionNum = await this.sectionNumber(user, course, draft.sectionId);
    const r = await this.write(user, (s) => s.client.authoringSaveQuiz(s.token, { ...toMoodleQuiz(draft), courseid: course.serverId!, section: sectionNum }));
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: r.data.cmid };
  }

  async getQuiz(user: AuthUser, moduleId: string): Promise<QuizEditorDto> {
    const { module } = await this.teachingModule(user, moduleId, 'quiz');
    const r = await this.write(user, (s) => s.client.authoringGetQuiz(s.token, module.serverId!));
    return fromMoodleQuiz(r.data, module.id);
  }

  async updateQuiz(user: AuthUser, moduleId: string, body: unknown): Promise<AuthoringResultDto> {
    const { module, course } = await this.teachingModule(user, moduleId, 'quiz');
    const current = fromMoodleQuiz((await this.write(user, (s) => s.client.authoringGetQuiz(s.token, module.serverId!))).data, module.id);
    const draft = readQuizDraft(body);
    // Locked quizzes keep their questions: only the settings change.
    const problems: string[] = current.locked ? quizIssues(draft).filter((p) => p !== 'questions') : quizDraftProblems(draft);
    if (problems.length) throw validation(problems);
    const def = toMoodleQuiz(current.locked ? { ...draft, questions: [] } : draft);
    await this.write(user, (s) =>
      s.client.authoringSaveQuiz(s.token, { ...def, courseid: course.serverId!, cmid: module.serverId!, replacequestions: !current.locked }),
    );
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: module.serverId! };
  }

  // ------------------------------------------------------------------ assignments (ADR-015)

  async createAssignment(user: AuthUser, courseId: string, body: unknown): Promise<AuthoringResultDto> {
    const course = await this.teachingCourse(user, courseId);
    const draft = readAssignmentDraft(body);
    const problems = assignmentIssues(draft);
    if (problems.length) throw validation(problems);
    const sectionNum = await this.sectionNumber(user, course, draft.sectionId);
    const r = await this.write(user, (s) => s.client.authoringSaveAssign(s.token, { ...toMoodleAssign(draft), courseid: course.serverId!, section: sectionNum }));
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: r.data.cmid };
  }

  async getAssignment(user: AuthUser, moduleId: string): Promise<AssignmentEditorDto> {
    const { module } = await this.teachingModule(user, moduleId, 'assign');
    const r = await this.write(user, (s) => s.client.authoringGetAssign(s.token, module.serverId!));
    const row = await this.prisma.assignment.findFirst({ where: { userId: user.id, serverId: r.data.assignid }, select: { id: true } });
    return fromMoodleAssign(r.data, module.id, row?.id ?? null);
  }

  async updateAssignment(user: AuthUser, moduleId: string, body: unknown): Promise<AuthoringResultDto> {
    const { module, course } = await this.teachingModule(user, moduleId, 'assign');
    const draft = readAssignmentDraft(body);
    const problems = assignmentIssues(draft);
    if (problems.length) throw validation(problems);
    const current = await this.write(user, (s) => s.client.authoringGetAssign(s.token, module.serverId!));
    await this.write(user, (s) =>
      s.client.authoringSaveAssign(s.token, { ...toMoodleAssign(draft, current.data.intro), courseid: course.serverId!, cmid: module.serverId! }),
    );
    await this.afterWrite(user, course);
    return { courseId: course.id, moodleId: module.serverId! };
  }

  // ------------------------------------------------------------------ internals

  /** Does this user teach the course (or administer the site)? */
  async canEdit(user: AuthUser, courseId: string): Promise<boolean> {
    if (user.role === UserRole.ADMIN || user.role === UserRole.SUPERADMIN) return true;
    const me = await this.prisma.courseParticipant.findFirst({
      where: { userId: user.id, courseId, moodleUserId: user.moodleUserId, roles: { hasSome: [...TEACHER_ROLE_SHORTNAMES] } },
      select: { id: true },
    });
    return !!me;
  }

  private async teachingCourse(user: AuthUser, courseId: string): Promise<Course> {
    const course = await this.prisma.course.findFirst({ where: { id: courseId, userId: user.id } });
    if (!course?.serverId) throw new NotFoundException('Course not found');
    if (!(await this.canEdit(user, course.id))) throw apiError(403, ApiErrorCode.FORBIDDEN, 'Only this course’s teachers can change it');
    return course;
  }

  private async teachingModule(user: AuthUser, moduleId: string, modType?: string) {
    const module = await this.prisma.module.findFirst({ where: { id: moduleId, userId: user.id } });
    if (!module?.serverId || (modType && module.modType !== modType)) throw new NotFoundException('Content not found');
    const course = await this.teachingCourse(user, module.courseId);
    return { module, course };
  }

  /** Our section id -> Moodle's section number (where new content goes). */
  private async sectionNumber(user: AuthUser, course: Course, sectionId: string | undefined): Promise<number> {
    if (!sectionId) throw validation(['sectionId is required']);
    const section = await this.prisma.section.findFirst({ where: { id: sectionId, userId: user.id, courseId: course.id } });
    if (!section) throw new NotFoundException('Section not found');
    return section.sectionIndex;
  }

  /** A Moodle write with plain-language errors. */
  private async write<T>(user: AuthUser, fn: (s: MoodleSession) => Promise<T>): Promise<T> {
    try {
      return await this.moodle.run(user.id, fn);
    } catch (err) {
      const cause = causeOf(err);
      if (cause instanceof MoodleApiError) {
        if (cause.errorcode === 'nopermissions' || cause.errorcode === 'requireloginerror') {
          throw apiError(403, ApiErrorCode.FORBIDDEN, 'Moodle refused: you do not have the permission to change this course', cause);
        }
        if (cause.errorcode === 'quizhasattempts') throw apiError(409, ApiErrorCode.CONFLICT, cause.message, cause);
        // The plugin's own checks (ADR-015), when Moodle's limits are stricter than ours (e.g. gradepointmax).
        const assignIssue = MOODLE_ASSIGN_ERRORS[cause.errorcode];
        if (assignIssue) throw validation([assignIssue]);
        if (/invalidrecord|servicenotavailable|accessexception/.test(cause.errorcode) && /external_functions|function/i.test(cause.message)) {
          this.pluginSeen = { at: Date.now(), available: false };
          throw apiError(502, ApiErrorCode.MOODLE_ERROR, 'The Moodle authoring plugin (local_mcauthoring) is not installed', cause);
        }
      }
      throw err;
    }
  }

  private async afterWrite(user: AuthUser, course: Course): Promise<void> {
    const others = await this.prisma.courseParticipant.findMany({
      where: { userId: user.id, courseId: course.id, moodleUserId: { not: user.moodleUserId } },
      select: { moodleUserId: true },
    });
    await this.mirror.markStale(others.map((p) => p.moodleUserId));
    try {
      await this.mirror.refreshAfterWrite(user);
    } catch (err) {
      // The change is in Moodle; the next read retries the mirror.
      this.log.warn(`mirror after authoring failed for ${user.username}: ${(err as Error).message}`);
    }
  }
}

/** local_mcauthoring_save_assign error codes -> our validation codes (AssignmentIssue). */
const MOODLE_ASSIGN_ERRORS: Record<string, string> = {
  invalidassignname: 'name',
  nosubmissiontype: 'submissionTypes',
  invalidassigndates: 'dates',
  invalidassigngrade: 'maxGrade',
  invalidmaxfiles: 'maxFiles',
};

function validation(details: string[]): HttpException {
  const body: ApiErrorBody = { statusCode: 400, code: ApiErrorCode.VALIDATION_FAILED, message: 'Invalid request', details };
  return new BadRequestException(body);
}

function requireText(v: unknown, field: string, max: number): string {
  if (typeof v !== 'string' || !v.trim()) throw validation([`${field} is required`]);
  if (v.length > max) throw validation([`${field} is too long (max ${max})`]);
  return v.trim();
}
