import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { buildContacts, buildGradebook, dueEventName, type LinkedAssignment } from '@mc/core';
import type { AssignmentsPort, ChatPort, EventsPort, FilesPort, GradesPort, GradingPort, UploadedFileData } from '@mc/core';
import {
  ApiErrorCode,
  SubmissionState,
  type AssignmentDto,
  type AuthUser,
  type CalendarEventDto,
  type CalendarEventInput,
  type ChatContactDto,
  type ChatMessageDto,
  type ConversationDto,
  type GradeDto,
  type GradebookOverviewDto,
  type GradeSubmissionRequest,
  type GradingItemDto,
  type MediaFileDto,
  type SaveSubmissionRequest,
  type SendChatMessageRequest,
  type SubmissionDto,
  type SyncChange,
  type SyncPushResult,
  dmConversationKey,
  chatMessageExtras,
} from '@mc/types';
import { apiError } from '../common/api-error.ts';
import { MoodleGateway } from '../moodle/moodle-gateway.service.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { displayNames } from './display-names.ts';
import { SyncPushService } from '../sync/sync-push.service.ts';

/**
 * Central (web) implementations of the shared domain ports. Reads come from
 * Postgres (scoped to the caller); writes go through SyncPushService, so a
 * browser write and a desktop push follow exactly the same rules.
 */
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

@Injectable()
class PushBacked {
  constructor(
    @Inject(PrismaService) protected readonly prisma: PrismaService,
    @Inject(SyncPushService) private readonly pushService: SyncPushService,
  ) {}

  /** Apply one change online and translate the outcome into an HTTP result. */
  protected async applyNow(user: AuthUser, change: SyncChange): Promise<SyncPushResult> {
    const { results, moodle } = await this.pushService.push(user, [change]);
    const r = results[0]!;
    if (r.status === 'applied') return r;
    if (r.status === 'retry') {
      if (moodle === 'reauth') throw apiError(401, ApiErrorCode.MOODLE_REAUTH_REQUIRED, 'Moodle session expired: reconnect with your password');
      throw apiError(503, ApiErrorCode.MOODLE_UNREACHABLE, 'Moodle is unreachable, try again later');
    }
    throw new ConflictException(r.message ?? 'Change refused');
  }
}

// ------------------------------------------------------------------ assignments

@Injectable()
export class CentralAssignments extends PushBacked implements AssignmentsPort {
  constructor(
    @Inject(PrismaService) prisma: PrismaService,
    @Inject(SyncPushService) push: SyncPushService,
    @Inject(MoodleGateway) private readonly moodle: MoodleGateway,
  ) {
    super(prisma, push);
  }

  async list(user: AuthUser, courseId?: string): Promise<AssignmentDto[]> {
    const rows = await this.prisma.assignment.findMany({
      where: { userId: user.id, ...(courseId ? { courseId } : {}) },
      include: { course: true, submissions: { where: { moodleUserId: user.moodleUserId }, orderBy: { localUpdatedAt: 'desc' } } },
      orderBy: [{ dueDate: 'asc' }, { name: 'asc' }],
    });
    const staged = await this.stagedFiles(user, rows.map((a) => a.id));
    const modules = await this.moduleIds(user, rows);
    return rows.map((a) => ({ ...toAssignmentDto(a, staged.get(a.id) ?? []), moduleId: modules.get(a.serverId ?? -1) ?? null }));
  }

  async get(user: AuthUser, id: string): Promise<AssignmentDto | null> {
    const a = await this.prisma.assignment.findFirst({
      where: { id, userId: user.id },
      include: { course: true, submissions: { where: { moodleUserId: user.moodleUserId }, orderBy: { localUpdatedAt: 'desc' } } },
    });
    if (!a) return null;
    const staged = await this.stagedFiles(user, [a.id]);
    const modules = await this.moduleIds(user, [a]);
    return { ...toAssignmentDto(a, staged.get(a.id) ?? []), moduleId: modules.get(a.serverId ?? -1) ?? null };
  }

  /** Moodle assign id -> our course module id (the 'assign' module whose instance it is): the teacher's edit link (ADR-015). */
  private async moduleIds(user: AuthUser, rows: { serverId: number | null }[]): Promise<Map<number, string>> {
    const ids = rows.map((r) => r.serverId).filter((id): id is number => id !== null);
    if (!ids.length) return new Map();
    const modules = await this.prisma.module.findMany({ where: { userId: user.id, modType: 'assign', instance: { in: ids } }, select: { id: true, instance: true } });
    return new Map(modules.map((m) => [m.instance!, m.id]));
  }

  /** Files staged for the next save, per assignment (they are the full new set: see attachFile). */
  private async stagedFiles(user: AuthUser, assignmentIds: string[]): Promise<Map<string, SubmissionDto['files']>> {
    const rows = await this.prisma.submissionUpload.findMany({
      where: { userId: user.id, assignmentId: { in: assignmentIds } },
      select: { id: true, assignmentId: true, filename: true, fileSize: true, mimeType: true },
      orderBy: { createdAt: 'asc' },
    });
    const map = new Map<string, SubmissionDto['files']>();
    for (const f of rows) {
      map.set(f.assignmentId!, [...(map.get(f.assignmentId!) ?? []), { id: f.id, filename: f.filename, fileSize: f.fileSize, mimeType: f.mimeType, pending: true }]);
    }
    return map;
  }

  /**
   * Staged uploads REPLACE Moodle's file set on the next save. Before the first
   * new file is staged, copy the files Moodle already holds into staging, so a
   * second attachment never silently drops the first one.
   */
  private async seedStagingFromMoodle(user: AuthUser, a: { id: string; serverId: number | null }, existing: { submittedFiles: string | null } | null) {
    if (!a.serverId || !moodleFiles(existing?.submittedFiles).length) return;
    if (await this.prisma.submissionUpload.count({ where: { userId: user.id, assignmentId: a.id } })) return;
    await this.moodle.run(user.id, async (s) => {
      const { data } = await s.client.getSubmissionStatus(s.token, a.serverId!);
      const files = data.lastattempt?.submission?.plugins?.find((p) => p.type === 'file')?.fileareas?.flatMap((f) => f.files ?? []) ?? [];
      for (const f of files) {
        const bytes = await s.client.fetchFile(f.fileurl, s.token);
        await this.prisma.submissionUpload.create({
          data: { id: randomUUID(), userId: user.id, assignmentId: a.id, filename: f.filename, mimeType: f.mimetype || null, fileSize: bytes.length, data: new Uint8Array(bytes) },
        });
      }
    });
  }

  async saveSubmission(user: AuthUser, assignmentId: string, req: SaveSubmissionRequest): Promise<SubmissionDto | null> {
    const a = await this.prisma.assignment.findFirst({ where: { id: assignmentId, userId: user.id } });
    if (!a) return null;
    const existing = await this.ownSubmission(user, assignmentId);
    this.assertEditable(existing);
    // Files staged by the web client for this assignment = the full new file set.
    const staged = await this.prisma.submissionUpload.findMany({ where: { userId: user.id, assignmentId }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    const r = await this.applyNow(user, {
      entity: 'assignment_submission',
      id: existing?.id ?? randomUUID(),
      op: 'upsert',
      baseVersion: null,
      data: { assignmentId, state: req.state, submissionText: req.submissionText, ...(staged.length ? { fileIds: staged.map((s) => s.id) } : {}) },
    });
    const row = await this.prisma.assignmentSubmission.findUniqueOrThrow({ where: { id: r.id } });
    return toSubmissionDto(row, []);
  }

  async attachFile(user: AuthUser, assignmentId: string, file: UploadedFileData): Promise<SubmissionDto | null> {
    const a = await this.prisma.assignment.findFirst({ where: { id: assignmentId, userId: user.id } });
    if (!a) return null;
    const existing = await this.ownSubmission(user, assignmentId);
    this.assertEditable(existing);
    await this.seedStagingFromMoodle(user, a, existing);
    const count = await this.prisma.submissionUpload.count({ where: { userId: user.id, assignmentId } });
    if (count >= a.maxFiles) throw new ConflictException(`Au plus ${a.maxFiles} fichier(s) pour ce devoir.`);
    await this.prisma.submissionUpload.create({
      data: { id: randomUUID(), userId: user.id, assignmentId, filename: file.filename, mimeType: file.mimeType, fileSize: file.data.length, data: new Uint8Array(file.data) },
    });
    return this.currentDto(user, assignmentId);
  }

  async removeFile(user: AuthUser, assignmentId: string, fileId: string): Promise<SubmissionDto | null> {
    const a = await this.prisma.assignment.findFirst({ where: { id: assignmentId, userId: user.id } });
    if (!a) return null;
    const existing = await this.ownSubmission(user, assignmentId);
    this.assertEditable(existing);
    const res = await this.prisma.submissionUpload.deleteMany({ where: { id: fileId, userId: user.id, assignmentId } });
    if (!res.count) return null;
    return this.currentDto(user, assignmentId);
  }

  private ownSubmission(user: AuthUser, assignmentId: string) {
    return this.prisma.assignmentSubmission.findFirst({
      where: { userId: user.id, assignmentId, moodleUserId: user.moodleUserId },
      orderBy: { localUpdatedAt: 'desc' },
    });
  }

  private assertEditable(s: { state: string } | null) {
    if (s && (s.state === 'SUBMITTED' || s.state === 'GRADED')) {
      throw new ConflictException('Ce devoir a déjà été remis et ne peut plus être modifié.');
    }
  }

  private async currentDto(user: AuthUser, assignmentId: string): Promise<SubmissionDto> {
    const [sub, staged] = await Promise.all([
      this.ownSubmission(user, assignmentId),
      this.prisma.submissionUpload.findMany({ where: { userId: user.id, assignmentId }, select: { id: true, filename: true, fileSize: true, mimeType: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    const stagedFiles = staged.map((f) => ({ id: f.id, filename: f.filename, fileSize: f.fileSize, mimeType: f.mimeType, pending: true }));
    if (sub) return toSubmissionDto(sub, stagedFiles);
    return { id: '', state: SubmissionState.DRAFT, submissionText: null, grade: null, feedback: null, sync: 'pending', updatedAt: new Date().toISOString(), files: stagedFiles };
  }
}

type SubRow = { id: string; state: string; submissionText: string | null; grade: number | null; feedback: string | null; syncStatus: string; localUpdatedAt: Date; submittedFiles?: string | null };
function toSubmissionDto(s: SubRow, staged: SubmissionDto['files']): SubmissionDto {
  return {
    id: s.id, state: s.state as SubmissionDto['state'], submissionText: s.submissionText, grade: s.grade, feedback: s.feedback,
    sync: 'synced', updatedAt: s.localUpdatedAt.toISOString(),
    files: staged.length ? staged : moodleFiles(s.submittedFiles),
  };
}

/** Files Moodle holds (from the mirror), shown when nothing new is staged. */
export function moodleFiles(json: string | null | undefined): SubmissionDto['files'] {
  if (!json) return [];
  try {
    return (JSON.parse(json) as { filename: string; filesize: number; mimetype: string }[]).map((f) => ({
      id: null, filename: f.filename, fileSize: f.filesize, mimeType: f.mimetype, pending: false,
    }));
  } catch {
    return [];
  }
}

function toAssignmentDto(a: {
  id: string; serverId: number | null; courseId: string; name: string; intro: string | null; allowSubmissionsFromDate: Date | null;
  dueDate: Date | null; cutoffDate: Date | null; requiresText: boolean; requiresFile: boolean; maxFiles: number; maxGrade: number;
  course: { title: string }; submissions: SubRow[];
}, staged: SubmissionDto['files'] = []): AssignmentDto {
  const sub = a.submissions[0] ?? null;
  return {
    id: a.id, serverId: a.serverId, courseId: a.courseId, courseTitle: a.course.title, name: a.name, intro: a.intro,
    allowSubmissionsFromDate: iso(a.allowSubmissionsFromDate), dueDate: iso(a.dueDate), cutoffDate: iso(a.cutoffDate),
    requiresText: a.requiresText, requiresFile: a.requiresFile, maxFiles: a.maxFiles, maxGrade: a.maxGrade,
    submission: sub ? toSubmissionDto(sub, staged) : null,
  };
}

// ------------------------------------------------------------------ grades

@Injectable()
export class CentralGrades implements GradesPort {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(user: AuthUser, courseId?: string): Promise<GradeDto[]> {
    const rows = await this.prisma.grade.findMany({
      where: { userId: user.id, ...(courseId ? { courseId } : {}) },
      include: { course: true },
      orderBy: [{ courseId: 'asc' }, { itemName: 'asc' }],
    });
    return rows.map((g) => ({
      id: g.id, courseId: g.courseId, courseTitle: g.course.title, itemName: g.itemName, itemType: g.itemType,
      grade: g.grade, maxGrade: g.maxGrade, percentage: g.percentage, feedback: g.feedback,
    }));
  }

  async overview(user: AuthUser, courseId: string): Promise<GradebookOverviewDto | null> {
    const course = await this.prisma.course.findFirst({ where: { id: courseId, userId: user.id }, select: { id: true, title: true } });
    if (!course) return null;
    const [assignments, participants] = await Promise.all([
      this.prisma.assignment.findMany({ where: { userId: user.id, courseId }, orderBy: [{ dueDate: 'asc' }, { name: 'asc' }], select: { id: true, name: true, maxGrade: true } }),
      this.prisma.courseParticipant.findMany({ where: { userId: user.id, courseId }, select: { moodleUserId: true, fullname: true, roles: true } }),
    ]);
    const grades = await this.prisma.assignmentSubmission.findMany({
      where: { userId: user.id, assignmentId: { in: assignments.map((a) => a.id) }, grade: { not: null } },
      orderBy: { attemptNumber: 'asc' },
      select: { assignmentId: true, moodleUserId: true, grade: true },
    });
    return buildGradebook({ course, assignments, participants, grades, viewerMoodleUserId: user.moodleUserId });
  }
}

// ------------------------------------------------------------------ grading (teachers)

@Injectable()
export class CentralGrading extends PushBacked implements GradingPort {
  async queue(user: AuthUser, assignmentId?: string): Promise<GradingItemDto[]> {
    const rows = await this.prisma.assignmentSubmission.findMany({
      where: { userId: user.id, moodleUserId: { not: user.moodleUserId }, ...(assignmentId ? { assignmentId } : {}) },
      include: { assignment: { include: { course: true } } },
      orderBy: [{ state: 'asc' }, { localUpdatedAt: 'asc' }],
    });
    return this.withNames(user, rows);
  }

  async grade(user: AuthUser, submissionId: string, req: GradeSubmissionRequest): Promise<GradingItemDto | null> {
    const sub = await this.prisma.assignmentSubmission.findFirst({ where: { id: submissionId, userId: user.id } });
    if (!sub || sub.moodleUserId === user.moodleUserId) return null;
    await this.applyNow(user, {
      entity: 'submission_grade', id: submissionId, op: 'upsert', baseVersion: null,
      data: { grade: req.grade, feedback: req.feedback ?? '' },
    });
    const row = await this.prisma.assignmentSubmission.findUniqueOrThrow({
      where: { id: submissionId }, include: { assignment: { include: { course: true } } },
    });
    return (await this.withNames(user, [row]))[0]!;
  }

  private async withNames(
    user: AuthUser,
    rows: (SubRow & { assignmentId: string; moodleUserId: number; serverTimemodified: number | null; assignment: { name: string; maxGrade: number; course: { title: string } } })[],
  ): Promise<GradingItemDto[]> {
    const people = await this.prisma.courseParticipant.findMany({
      where: { userId: user.id, moodleUserId: { in: rows.map((r) => r.moodleUserId) } },
      select: { moodleUserId: true, fullname: true },
    });
    const names = new Map(people.map((p) => [p.moodleUserId, p.fullname]));
    return rows.map((r) => ({
      submissionId: r.id, assignmentId: r.assignmentId, assignmentName: r.assignment.name, courseTitle: r.assignment.course.title,
      maxGrade: r.assignment.maxGrade, studentMoodleUserId: r.moodleUserId, studentName: names.get(r.moodleUserId) ?? `Étudiant ${r.moodleUserId}`,
      state: r.state as GradingItemDto['state'], submissionText: r.submissionText, grade: r.grade, feedback: r.feedback, sync: 'synced',
      submittedAt: r.serverTimemodified ? new Date(r.serverTimemodified * 1000).toISOString() : null,
      files: moodleFiles(r.submittedFiles),
    }));
  }
}

// ------------------------------------------------------------------ calendar

@Injectable()
export class CentralEvents extends PushBacked implements EventsPort {
  async list(user: AuthUser, range: { from?: Date; to?: Date }): Promise<CalendarEventDto[]> {
    const rows = await this.prisma.calendarEvent.findMany({
      where: { userId: user.id, isDeleted: false, timeStart: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) } },
      orderBy: { timeStart: 'asc' },
    });
    const assignmentIds = await this.assignmentIdsOf(user, rows);
    return rows.map((e) => toEventDto(e, assignmentIds));
  }

  /** Moodle assign instance -> our assignment id, for due-date events. */
  private async assignmentIdsOf(user: AuthUser, rows: { modName: string | null; modInstance: number | null }[]) {
    const instances = rows.filter((e) => e.modName === 'assign' && e.modInstance).map((e) => e.modInstance!);
    if (!instances.length) return new Map<number, LinkedAssignment>();
    const a = await this.prisma.assignment.findMany({ where: { userId: user.id, serverId: { in: instances } }, select: { id: true, serverId: true, name: true } });
    return new Map(a.map((x) => [x.serverId!, { id: x.id, name: x.name }]));
  }

  async create(user: AuthUser, input: CalendarEventInput): Promise<CalendarEventDto> {
    const r = await this.applyNow(user, { entity: 'calendar_event', id: randomUUID(), op: 'upsert', baseVersion: null, data: { ...input } });
    return toEventDto(await this.prisma.calendarEvent.findUniqueOrThrow({ where: { id: r.id } }), new Map());
  }

  async update(user: AuthUser, id: string, input: CalendarEventInput): Promise<CalendarEventDto | null> {
    const e = await this.prisma.calendarEvent.findFirst({ where: { id, userId: user.id } });
    if (!e) return null;
    if (e.eventType !== 'user') throw new ForbiddenException('Seuls vos événements personnels sont modifiables.');
    await this.applyNow(user, { entity: 'calendar_event', id, op: 'upsert', baseVersion: e.localUpdatedAt.toISOString(), data: { ...input } });
    return toEventDto(await this.prisma.calendarEvent.findUniqueOrThrow({ where: { id } }), new Map());
  }

  async remove(user: AuthUser, id: string): Promise<boolean> {
    const e = await this.prisma.calendarEvent.findFirst({ where: { id, userId: user.id } });
    if (!e) return false;
    if (e.eventType !== 'user') throw new ForbiddenException('Seuls vos événements personnels peuvent être supprimés.');
    await this.applyNow(user, { entity: 'calendar_event', id, op: 'delete', baseVersion: e.localUpdatedAt.toISOString(), data: null });
    return true;
  }
}

function toEventDto(
  e: { id: string; name: string; description: string | null; eventType: string; timeStart: Date; timeDuration: number; courseId: string | null; modName: string | null; modInstance: number | null },
  assignments: Map<number, LinkedAssignment>,
): CalendarEventDto {
  const linked = e.modName === 'assign' && e.modInstance ? assignments.get(e.modInstance) : undefined;
  return {
    id: e.id, name: dueEventName(e, linked), description: e.description, eventType: e.eventType, timeStart: e.timeStart.toISOString(),
    timeDuration: e.timeDuration, courseId: e.courseId, editable: e.eventType === 'user', sync: 'synced',
    assignmentId: linked?.id ?? null,
  };
}

// ------------------------------------------------------------------ chat

@Injectable()
export class CentralChat extends PushBacked implements ChatPort {
  async contacts(user: AuthUser): Promise<ChatContactDto[]> {
    const people = await this.prisma.courseParticipant.findMany({
      where: { userId: user.id },
      select: { moodleUserId: true, fullname: true, roles: true, course: { select: { shortName: true, title: true } } },
    });
    return buildContacts(user.moodleUserId, people.map((p) => ({ ...p, courseShortName: p.course.shortName ?? p.course.title })));
  }

  async conversations(user: AuthUser): Promise<ConversationDto[]> {
    const msgs = await this.prisma.chatMessage.findMany({
      where: { OR: [{ senderUserId: user.id }, { recipientMoodleUserId: user.moodleUserId }] },
      include: { sender: { select: { moodleUserId: true } } },
      orderBy: { sentAt: 'desc' },
    });
    const latest = new Map<string, (typeof msgs)[number]>();
    for (const m of msgs) if (!latest.has(m.conversationKey)) latest.set(m.conversationKey, m);
    const others = [...latest.values()].map((m) => (m.sender.moodleUserId === user.moodleUserId ? m.recipientMoodleUserId : m.sender.moodleUserId));
    const names = await displayNames(this.prisma, user.id, others);
    const unread = new Map<string, number>();
    for (const m of msgs) {
      if (m.recipientMoodleUserId === user.moodleUserId && !m.readAt) unread.set(m.conversationKey, (unread.get(m.conversationKey) ?? 0) + 1);
    }
    return [...latest.values()].map((m) => {
      const other = m.sender.moodleUserId === user.moodleUserId ? m.recipientMoodleUserId : m.sender.moodleUserId;
      return { key: m.conversationKey, otherMoodleUserId: other, otherName: names.get(other) ?? `Utilisateur ${other}`, lastMessage: toChatDto(m), unreadCount: unread.get(m.conversationKey) ?? 0 };
    });
  }

  async messages(user: AuthUser, key: string): Promise<ChatMessageDto[]> {
    if (!key.split(':').slice(1).map(Number).includes(user.moodleUserId)) return [];
    const msgs = await this.prisma.chatMessage.findMany({
      where: { conversationKey: key },
      include: { sender: { select: { moodleUserId: true } } },
      orderBy: { sentAt: 'asc' },
    });
    // Opening the conversation reads it. Raw SQL: reading must not bump updatedAt
    // (the sync cursor), or every read would re-send the messages to all devices.
    await this.prisma.$executeRaw`UPDATE "ChatMessage" SET "readAt" = NOW() WHERE "conversationKey" = ${key} AND "recipientMoodleUserId" = ${user.moodleUserId} AND "readAt" IS NULL`;
    return msgs.map(toChatDto);
  }

  async send(user: AuthUser, req: SendChatMessageRequest): Promise<ChatMessageDto> {
    const r = await this.applyNow(user, {
      entity: 'chat_message',
      id: randomUUID(),
      op: 'upsert',
      baseVersion: null,
      data: { conversationKey: dmConversationKey(user.moodleUserId, req.recipientMoodleUserId), recipientMoodleUserId: req.recipientMoodleUserId, body: req.body },
    });
    const m = await this.prisma.chatMessage.findUniqueOrThrow({ where: { id: r.id }, include: { sender: { select: { moodleUserId: true } } } });
    return toChatDto(m);
  }
}

function toChatDto(m: { id: string; conversationKey: string; recipientMoodleUserId: number; body: string; sentAt: Date; sender: { moodleUserId: number }; kind?: string; meta?: unknown }): ChatMessageDto {
  return {
    id: m.id, conversationKey: m.conversationKey, senderMoodleUserId: m.sender.moodleUserId, recipientMoodleUserId: m.recipientMoodleUserId,
    body: m.body, sentAt: m.sentAt.toISOString(), sync: 'synced',
    ...chatMessageExtras(m.kind, m.meta), // call lines and shared files (ADR-010)
  };
}

// ------------------------------------------------------------------ files

@Injectable()
export class CentralFiles implements FilesPort {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MoodleGateway) private readonly moodle: MoodleGateway,
  ) {}

  async list(user: AuthUser, courseId?: string): Promise<MediaFileDto[]> {
    const rows = await this.prisma.moodleFile.findMany({
      // A "page" module's generated index.html is read in the course, not a file to list.
      where: { userId: user.id, NOT: { module: { modType: 'page' } }, ...(courseId ? { module: { courseId } } : {}) },
      include: { module: { include: { course: true } } },
      orderBy: { filename: 'asc' },
    });
    return rows.map((f) => ({
      id: f.id, filename: f.filename, mimeType: f.mimeType, fileSize: f.fileSize,
      courseId: f.module?.courseId ?? null, courseTitle: f.module?.course.title ?? null, moduleName: f.module?.name ?? null,
      downloaded: false, // the browser has no device store
    }));
  }

  /** "Keep on this device" is a desktop feature. */
  async download(): Promise<MediaFileDto | null> {
    return null;
  }

  async removeDownload(): Promise<MediaFileDto | null> {
    return null;
  }

  async content(user: AuthUser, id: string) {
    const f = await this.prisma.moodleFile.findFirst({ where: { id, userId: user.id } });
    if (!f) return null;
    const data = await this.moodle.run(user.id, (s) => s.client.fetchFile(f.moodleUrl, s.token));
    return { filename: f.filename, mimeType: f.mimeType, data };
  }
}
