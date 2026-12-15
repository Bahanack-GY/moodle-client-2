import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildContacts, buildGradebook, dueEventName, type LinkedAssignment } from '@mc/core';
import type { AssignmentsPort, ChatPort, CoursesRepository, EventsPort, FilesPort, GradesPort, GradingPort, UploadedFileData } from '@mc/core';
import {
  UserRole,
  chatMessageExtras,
  dmConversationKey,
  toParticipantDtos,
  type AssignmentDto,
  type AuthUser,
  type CalendarEventDto,
  type CalendarEventInput,
  type ChatContactDto,
  type ChatMessageDto,
  type ConversationDto,
  type CourseDetailDto,
  type CourseDto,
  type CourseParticipantDto,
  type GradeDto,
  type GradebookOverviewDto,
  type GradeSubmissionRequest,
  type GradingItemDto,
  type ItemSyncState,
  type MediaFileDto,
  type SaveSubmissionRequest,
  type SendChatMessageRequest,
  type SubmissionDto,
} from '@mc/types';
import { CentralClient } from '../central/central-client.ts';
import { Databases, type UserClient } from '../db/databases.service.ts';
import { queueChange } from '../sync/outbox.ts';
import { SyncEngine } from '../sync/sync-engine.service.ts';

const syncOf = (s: string): ItemSyncState => (s === 'PENDING_PUSH' ? 'pending' : s === 'CONFLICT' ? 'conflict' : 'synced');
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Base: every local repository works on the caller's own profile DB. */
abstract class LocalRepo {
  constructor(
    @Inject(Databases) protected readonly dbs: Databases,
    @Inject(SyncEngine) protected readonly sync: SyncEngine,
  ) {}
  protected db(user: AuthUser): Promise<UserClient> {
    return this.dbs.forProfile(user.id);
  }
}

// ------------------------------------------------------------------ courses

@Injectable()
export class LocalCoursesRepository extends LocalRepo implements CoursesRepository {
  async listCourses(user: AuthUser): Promise<CourseDto[]> {
    const db = await this.db(user);
    const teachers = await localTeachers(db);
    return (await db.course.findMany({ orderBy: [{ startDate: 'desc' }, { title: 'asc' }] })).map((c) => courseDto(c, teachers.get(c.id) ?? []));
  }

  async listParticipants(user: AuthUser, courseId: string): Promise<CourseParticipantDto[] | null> {
    return localParticipants(await this.db(user), user, courseId);
  }

  async getCourse(user: AuthUser, courseId: string): Promise<CourseDetailDto | null> {
    const db = await this.db(user);
    const c = await db.course.findUnique({
      where: { id: courseId },
      include: { sections: { orderBy: { sectionIndex: 'asc' }, include: { modules: { orderBy: { sortOrder: 'asc' }, include: { files: true } } } } },
    });
    if (!c) return null;
    const teachers = await localTeachers(db);
    const me = await db.courseParticipant.findFirst({ where: { courseId: c.id, moodleUserId: user.moodleUserId }, select: { roles: true } });
    const myRoles = me ? (JSON.parse(me.roles) as string[]) : [];
    return {
      ...courseDto(c, teachers.get(c.id) ?? []),
      // Authoring itself goes through central (online only, ADR-011); this only decides whether to offer it.
      canEdit: myRoles.some((r) => TEACHER_ROLES.has(r)) || user.role === UserRole.ADMIN || user.role === UserRole.SUPERADMIN,
      sections: c.sections.map((s) => ({
        id: s.id, serverId: s.serverId, name: s.name, sectionIndex: s.sectionIndex, summary: s.summary, visible: s.visible,
        modules: s.modules.map((m) => ({
          id: m.id, serverId: m.serverId, name: m.name, modType: m.modType, visible: m.visible, description: m.description, externalUrl: m.externalUrl,
          files: m.files.map((f) => ({ id: f.id, filename: f.filename, mimeType: f.mimeType, fileSize: f.fileSize })),
        })),
      })),
    };
  }
}

export async function localParticipants(db: UserClient, user: AuthUser, courseId: string): Promise<CourseParticipantDto[] | null> {
  const course = await db.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!course) return null;
  const rows = (await db.courseParticipant.findMany({ where: { courseId }, select: { moodleUserId: true, fullname: true, email: true, roles: true } }))
    .map((r) => ({ ...r, roles: JSON.parse(r.roles) as string[] }));
  const me = rows.find((r) => r.moodleUserId === user.moodleUserId);
  const showEmail = !!me?.roles.some((r) => TEACHER_ROLES.has(r)) || user.role === UserRole.ADMIN || user.role === UserRole.SUPERADMIN;
  return toParticipantDtos(rows, { meMoodleUserId: user.moodleUserId, showEmail, teacherRoles: TEACHER_ROLES });
}

/** Teacher names per course from the synced participants (roles stored as a JSON array). */
async function localTeachers(db: UserClient): Promise<Map<string, string[]>> {
  const people = await db.courseParticipant.findMany({ select: { courseId: true, fullname: true, roles: true } });
  const map = new Map<string, string[]>();
  for (const p of people) {
    const roles = JSON.parse(p.roles) as string[];
    const names = map.get(p.courseId) ?? [];
    // Distinct Moodle accounts can share a display name: show each name once.
    if (roles.some((r) => TEACHER_ROLES.has(r)) && !names.includes(p.fullname)) map.set(p.courseId, [...names, p.fullname]);
  }
  return map;
}

const TEACHER_ROLES = new Set(['editingteacher', 'teacher', 'manager', 'coursecreator']);

function courseDto(c: { id: string; serverId: number | null; title: string; shortName: string | null; summary: string | null; categoryName: string | null; startDate: Date | null; endDate: Date | null; visible: boolean; imageUrl: string | null; lastSyncedAt: Date | null }, teachers: string[]): CourseDto {
  return {
    id: c.id, serverId: c.serverId, title: c.title, shortName: c.shortName, summary: c.summary, categoryName: c.categoryName,
    startDate: iso(c.startDate), endDate: iso(c.endDate), visible: c.visible, imageUrl: c.imageUrl, lastSyncedAt: iso(c.lastSyncedAt),
    teachers,
  };
}

// ------------------------------------------------------------------ assignments

@Injectable()
export class LocalAssignments extends LocalRepo implements AssignmentsPort {
  async list(user: AuthUser, courseId?: string): Promise<AssignmentDto[]> {
    const db = await this.db(user);
    const rows = await db.assignment.findMany({
      where: courseId ? { courseId } : {},
      include: { course: true, submissions: { where: { moodleUserId: user.moodleUserId }, orderBy: { updatedAt: 'desc' }, include: { files: true } } },
      orderBy: [{ dueDate: 'asc' }, { name: 'asc' }],
    });
    return rows.map(assignmentDto);
  }

  async get(user: AuthUser, id: string): Promise<AssignmentDto | null> {
    const db = await this.db(user);
    const a = await db.assignment.findUnique({
      where: { id },
      include: { course: true, submissions: { where: { moodleUserId: user.moodleUserId }, orderBy: { updatedAt: 'desc' }, include: { files: true } } },
    });
    return a ? assignmentDto(a) : null;
  }

  async saveSubmission(user: AuthUser, assignmentId: string, req: SaveSubmissionRequest): Promise<SubmissionDto | null> {
    const db = await this.db(user);
    const assignment = await db.assignment.findUnique({ where: { id: assignmentId } });
    if (!assignment) return null;
    const row = await db.$transaction(async (tx) => {
      const saved = await this.upsertOwn(tx as unknown as UserClient, user, assignmentId, { submissionText: req.submissionText, state: req.state });
      await queueChange(tx, 'assignment_submission', saved.id, 'upsert');
      return saved;
    });
    this.sync.poke();
    return this.dtoById(db, row.id);
  }

  /** Attach a file on the device; it reaches Moodle with the submission at the next sync. */
  async attachFile(user: AuthUser, assignmentId: string, file: UploadedFileData): Promise<SubmissionDto | null> {
    const db = await this.db(user);
    const assignment = await db.assignment.findUnique({ where: { id: assignmentId } });
    if (!assignment) return null;
    const fileId = randomUUID();
    const dir = path.join(this.dbs.filesDir(user.id), 'submissions');
    mkdirSync(dir, { recursive: true });
    const sub = await db.$transaction(async (tx) => {
      const own = await this.upsertOwn(tx as unknown as UserClient, user, assignmentId, {});
      const count = await tx.submissionFile.count({ where: { submissionId: own.id } });
      if (count >= assignment.maxFiles) throw new ConflictException(`Au plus ${assignment.maxFiles} fichier(s) pour ce devoir.`);
      writeFileSync(path.join(dir, fileId), file.data); // stored by id: a file name is never used as a path
      await tx.submissionFile.create({
        data: { id: fileId, submissionId: own.id, filename: file.filename, mimeType: file.mimeType, fileSize: file.data.length, localPath: fileId },
      });
      await queueChange(tx, 'assignment_submission', own.id, 'upsert');
      return own;
    });
    this.sync.poke();
    return this.dtoById(db, sub.id);
  }

  async removeFile(user: AuthUser, assignmentId: string, fileId: string): Promise<SubmissionDto | null> {
    const db = await this.db(user);
    const f = await db.submissionFile.findUnique({ where: { id: fileId }, include: { submission: true } });
    if (!f || f.submission.assignmentId !== assignmentId || f.submission.moodleUserId !== user.moodleUserId) return null;
    if (f.submission.state === 'SUBMITTED' || f.submission.state === 'GRADED') {
      throw new ConflictException('Ce devoir a déjà été remis et ne peut plus être modifié.');
    }
    await db.$transaction(async (tx) => {
      await tx.submissionFile.delete({ where: { id: fileId } });
      await tx.assignmentSubmission.update({ where: { id: f.submissionId }, data: { syncStatus: 'PENDING_PUSH' } });
      await queueChange(tx, 'assignment_submission', f.submissionId, 'upsert');
    });
    rmSync(path.join(this.dbs.filesDir(user.id), 'submissions', f.localPath), { force: true });
    this.sync.poke();
    return this.dtoById(db, f.submissionId);
  }

  /** The user's own submission for an assignment, created as a draft if needed. */
  private async upsertOwn(tx: UserClient, user: AuthUser, assignmentId: string, patch: { submissionText?: string; state?: 'DRAFT' | 'SUBMITTED' }) {
    const existing = await tx.assignmentSubmission.findFirst({ where: { assignmentId, moodleUserId: user.moodleUserId }, orderBy: { updatedAt: 'desc' } });
    if (existing && (existing.state === 'SUBMITTED' || existing.state === 'GRADED')) {
      throw new ConflictException('Ce devoir a déjà été remis et ne peut plus être modifié.');
    }
    return existing
      ? tx.assignmentSubmission.update({ where: { id: existing.id }, data: { ...patch, syncStatus: 'PENDING_PUSH' } })
      : tx.assignmentSubmission.create({
          data: { id: randomUUID(), assignmentId, moodleUserId: user.moodleUserId, submissionText: patch.submissionText ?? '', state: patch.state ?? 'DRAFT', syncStatus: 'PENDING_PUSH' },
        });
  }

  private async dtoById(db: UserClient, id: string): Promise<SubmissionDto> {
    return submissionDto(await db.assignmentSubmission.findUniqueOrThrow({ where: { id }, include: { files: true } }));
  }
}

type SubmissionRow = {
  id: string; state: string; submissionText: string | null; grade: number | null; feedback: string | null; syncStatus: string; updatedAt: Date;
  submittedFiles?: string | null; files?: { id: string; filename: string; fileSize: number; mimeType: string | null }[];
};
function submissionDto(s: SubmissionRow): SubmissionDto {
  const pending = s.syncStatus !== 'SYNCED';
  const local = (s.files ?? []).map((f) => ({ id: f.id, filename: f.filename, fileSize: f.fileSize, mimeType: f.mimeType, pending }));
  return {
    id: s.id, state: s.state as SubmissionDto['state'], submissionText: s.submissionText, grade: s.grade, feedback: s.feedback,
    sync: syncOf(s.syncStatus), updatedAt: s.updatedAt.toISOString(),
    files: local.length ? local : moodleFilesOf(s.submittedFiles),
  };
}

function moodleFilesOf(json: string | null | undefined): SubmissionDto['files'] {
  if (!json) return [];
  try {
    return (JSON.parse(json) as { filename: string; filesize: number; mimetype: string }[]).map((f) => ({
      id: null, filename: f.filename, fileSize: f.filesize, mimeType: f.mimetype, pending: false,
    }));
  } catch {
    return [];
  }
}

/** Moodle assign id -> the local id of its course module (the teacher's edit link, ADR-015). */
async function moduleIds(db: UserClient, rows: { serverId: number | null }[]): Promise<Map<number, string>> {
  const ids = rows.map((r) => r.serverId).filter((id): id is number => id !== null);
  if (!ids.length) return new Map();
  const modules = await db.module.findMany({ where: { modType: 'assign', instance: { in: ids } }, select: { id: true, instance: true } });
  return new Map(modules.map((m) => [m.instance!, m.id]));
}

function assignmentDto(a: {
  id: string; serverId: number | null; courseId: string; name: string; intro: string | null; allowSubmissionsFromDate: Date | null;
  dueDate: Date | null; cutoffDate: Date | null; requiresText: boolean; requiresFile: boolean; maxFiles: number; maxGrade: number;
  course: { title: string }; submissions: SubmissionRow[];
}): AssignmentDto {
  const sub = a.submissions.find((s) => s.syncStatus === 'PENDING_PUSH') ?? a.submissions[0] ?? null;
  return {
    id: a.id, serverId: a.serverId, courseId: a.courseId, courseTitle: a.course.title, name: a.name, intro: a.intro,
    allowSubmissionsFromDate: iso(a.allowSubmissionsFromDate), dueDate: iso(a.dueDate), cutoffDate: iso(a.cutoffDate),
    requiresText: a.requiresText, requiresFile: a.requiresFile, maxFiles: a.maxFiles, maxGrade: a.maxGrade,
    submission: sub ? submissionDto(sub) : null,
  };
}

// ------------------------------------------------------------------ grading (teachers, offline-capable)

@Injectable()
export class LocalGrading extends LocalRepo implements GradingPort {
  async queue(user: AuthUser, assignmentId?: string): Promise<GradingItemDto[]> {
    const db = await this.db(user);
    const rows = await db.assignmentSubmission.findMany({
      where: { moodleUserId: { not: user.moodleUserId }, ...(assignmentId ? { assignmentId } : {}) },
      include: { assignment: { include: { course: true } } },
      orderBy: [{ state: 'asc' }, { updatedAt: 'asc' }],
    });
    return this.withNames(db, rows);
  }

  async grade(user: AuthUser, submissionId: string, req: GradeSubmissionRequest): Promise<GradingItemDto | null> {
    const db = await this.db(user);
    const sub = await db.assignmentSubmission.findUnique({ where: { id: submissionId }, include: { assignment: true } });
    if (!sub || sub.moodleUserId === user.moodleUserId) return null;
    if (req.grade > sub.assignment.maxGrade) {
      throw new ConflictException(`La note doit être comprise entre 0 et ${sub.assignment.maxGrade}.`);
    }
    await db.$transaction(async (tx) => {
      await tx.assignmentSubmission.update({
        where: { id: submissionId },
        data: { grade: req.grade, feedback: req.feedback ?? null, state: 'GRADED', gradedAt: new Date(), syncStatus: 'PENDING_PUSH' },
      });
      await queueChange(tx, 'submission_grade', submissionId, 'upsert');
    });
    this.sync.poke();
    const row = await db.assignmentSubmission.findUniqueOrThrow({ where: { id: submissionId }, include: { assignment: { include: { course: true } } } });
    return (await this.withNames(db, [row]))[0]!;
  }

  private async withNames(
    db: UserClient,
    rows: (SubmissionRow & { assignmentId: string; moodleUserId: number; assignment: { name: string; maxGrade: number; course: { title: string } } })[],
  ): Promise<GradingItemDto[]> {
    const people = await db.courseParticipant.findMany({ where: { moodleUserId: { in: rows.map((r) => r.moodleUserId) } }, select: { moodleUserId: true, fullname: true } });
    const names = new Map(people.map((p) => [p.moodleUserId, p.fullname]));
    return rows.map((r) => ({
      submissionId: r.id, assignmentId: r.assignmentId, assignmentName: r.assignment.name, courseTitle: r.assignment.course.title,
      maxGrade: r.assignment.maxGrade, studentMoodleUserId: r.moodleUserId, studentName: names.get(r.moodleUserId) ?? `Étudiant ${r.moodleUserId}`,
      state: r.state as GradingItemDto['state'], submissionText: r.submissionText, grade: r.grade, feedback: r.feedback, sync: syncOf(r.syncStatus),
      submittedAt: r.updatedAt.toISOString(), files: moodleFilesOf(r.submittedFiles),
    }));
  }
}

// ------------------------------------------------------------------ grades

@Injectable()
export class LocalGrades extends LocalRepo implements GradesPort {
  async list(user: AuthUser, courseId?: string): Promise<GradeDto[]> {
    const db = await this.db(user);
    const rows = await db.grade.findMany({ where: courseId ? { courseId } : {}, include: { course: true }, orderBy: [{ courseId: 'asc' }, { itemName: 'asc' }] });
    return rows.map((g) => ({
      id: g.id, courseId: g.courseId, courseTitle: g.course.title, itemName: g.itemName, itemType: g.itemType,
      grade: g.grade, maxGrade: g.maxGrade, percentage: g.percentage, feedback: g.feedback,
    }));
  }

  /** Same gradebook as central, from the synced copy: works offline. */
  async overview(user: AuthUser, courseId: string): Promise<GradebookOverviewDto | null> {
    const db = await this.db(user);
    const course = await db.course.findUnique({ where: { id: courseId }, select: { id: true, title: true } });
    if (!course) return null;
    const [assignments, people] = await Promise.all([
      db.assignment.findMany({ where: { courseId }, orderBy: [{ dueDate: 'asc' }, { name: 'asc' }], select: { id: true, name: true, maxGrade: true } }),
      db.courseParticipant.findMany({ where: { courseId }, select: { moodleUserId: true, fullname: true, roles: true } }),
    ]);
    const grades = await db.assignmentSubmission.findMany({
      where: { assignmentId: { in: assignments.map((a) => a.id) }, grade: { not: null } },
      orderBy: { attemptNumber: 'asc' },
      select: { assignmentId: true, moodleUserId: true, grade: true },
    });
    const participants = people.map((p) => ({ ...p, roles: JSON.parse(p.roles) as string[] }));
    return buildGradebook({ course, assignments, participants, grades, viewerMoodleUserId: user.moodleUserId });
  }
}

// ------------------------------------------------------------------ calendar

@Injectable()
export class LocalEvents extends LocalRepo implements EventsPort {
  async list(user: AuthUser, range: { from?: Date; to?: Date }): Promise<CalendarEventDto[]> {
    const db = await this.db(user);
    const rows = await db.calendarEvent.findMany({
      where: { isDeleted: false, timeStart: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) } },
      orderBy: { timeStart: 'asc' },
    });
    const instances = rows.filter((e) => e.modName === 'assign' && e.modInstance).map((e) => e.modInstance!);
    const assignments = instances.length ? await db.assignment.findMany({ where: { serverId: { in: instances } }, select: { id: true, serverId: true, name: true } }) : [];
    const byInstance = new Map(assignments.map((a) => [a.serverId!, { id: a.id, name: a.name }]));
    return rows.map((e) => eventDto(e, byInstance));
  }

  async create(user: AuthUser, input: CalendarEventInput): Promise<CalendarEventDto> {
    const db = await this.db(user);
    const row = await db.$transaction(async (tx) => {
      const e = await tx.calendarEvent.create({
        data: {
          id: randomUUID(), name: input.name, description: input.description ?? null, eventType: 'user',
          timeStart: new Date(input.timeStart), timeDuration: input.timeDuration, syncStatus: 'PENDING_PUSH',
        },
      });
      await queueChange(tx, 'calendar_event', e.id, 'upsert');
      return e;
    });
    this.sync.poke();
    return eventDto(row);
  }

  async update(user: AuthUser, id: string, input: CalendarEventInput): Promise<CalendarEventDto | null> {
    const db = await this.db(user);
    const existing = await db.calendarEvent.findUnique({ where: { id } });
    if (!existing || existing.isDeleted) return null;
    if (existing.eventType !== 'user') throw new ForbiddenException('Seuls vos événements personnels sont modifiables.');
    const row = await db.$transaction(async (tx) => {
      const e = await tx.calendarEvent.update({
        where: { id },
        data: { name: input.name, description: input.description ?? null, timeStart: new Date(input.timeStart), timeDuration: input.timeDuration, syncStatus: 'PENDING_PUSH' },
      });
      await queueChange(tx, 'calendar_event', id, 'upsert');
      return e;
    });
    this.sync.poke();
    return eventDto(row);
  }

  async remove(user: AuthUser, id: string): Promise<boolean> {
    const db = await this.db(user);
    const existing = await db.calendarEvent.findUnique({ where: { id } });
    if (!existing || existing.isDeleted) return false;
    if (existing.eventType !== 'user') throw new ForbiddenException('Seuls vos événements personnels peuvent être supprimés.');
    await db.$transaction(async (tx) => {
      if (existing.version === null && existing.serverId === null) {
        // Never reached the server: forget it entirely, nothing to push.
        await tx.syncOutbox.deleteMany({ where: { entity: 'calendar_event', entityId: id } });
        await tx.calendarEvent.delete({ where: { id } });
      } else {
        await tx.calendarEvent.update({ where: { id }, data: { isDeleted: true, syncStatus: 'PENDING_PUSH' } });
        await queueChange(tx, 'calendar_event', id, 'delete');
      }
    });
    this.sync.poke();
    return true;
  }
}

function eventDto(
  e: { id: string; name: string; description: string | null; eventType: string; timeStart: Date; timeDuration: number; courseId: string | null; syncStatus: string; modName?: string | null; modInstance?: number | null },
  byInstance: Map<number, LinkedAssignment> = new Map(),
): CalendarEventDto {
  const linked = e.modName === 'assign' && e.modInstance ? byInstance.get(e.modInstance) : undefined;
  return {
    assignmentId: linked?.id ?? null,
    id: e.id, name: dueEventName(e, linked), description: e.description, eventType: e.eventType, timeStart: e.timeStart.toISOString(),
    timeDuration: e.timeDuration, courseId: e.courseId, editable: e.eventType === 'user', sync: syncOf(e.syncStatus),
  };
}

// ------------------------------------------------------------------ chat

@Injectable()
export class LocalChat extends LocalRepo implements ChatPort {
  async contacts(user: AuthUser): Promise<ChatContactDto[]> {
    const db = await this.db(user);
    const people = await db.courseParticipant.findMany({
      select: { moodleUserId: true, fullname: true, roles: true, course: { select: { shortName: true, title: true } } },
    });
    return buildContacts(user.moodleUserId, people.map((p) => ({ ...p, roles: JSON.parse(p.roles) as string[], courseShortName: p.course.shortName ?? p.course.title })));
  }

  async conversations(user: AuthUser): Promise<ConversationDto[]> {
    const db = await this.db(user);
    const msgs = await db.chatMessage.findMany({ orderBy: { sentAt: 'desc' } });
    const latest = new Map<string, (typeof msgs)[number]>();
    for (const m of msgs) if (!latest.has(m.conversationKey)) latest.set(m.conversationKey, m);
    const names = await this.names(db);
    const unread = new Map<string, number>();
    for (const m of msgs) {
      if (m.recipientMoodleUserId === user.moodleUserId && !m.readAt) unread.set(m.conversationKey, (unread.get(m.conversationKey) ?? 0) + 1);
    }
    return [...latest.values()].map((m) => {
      const otherIsSender = m.senderMoodleUserId !== user.moodleUserId;
      const other = otherIsSender ? m.senderMoodleUserId : m.recipientMoodleUserId;
      // Course participants first, then the name the central server attached (people outside the courses).
      const otherName = names.get(other) ?? (otherIsSender ? m.senderName : m.recipientName) ?? `Utilisateur ${other}`;
      return { key: m.conversationKey, otherMoodleUserId: other, otherName, lastMessage: chatDto(m), unreadCount: unread.get(m.conversationKey) ?? 0 };
    });
  }

  async messages(user: AuthUser, key: string): Promise<ChatMessageDto[]> {
    if (!key.split(':').slice(1).map(Number).includes(user.moodleUserId)) return []; // not a party to it
    const db = await this.db(user);
    const msgs = await db.chatMessage.findMany({ where: { conversationKey: key }, orderBy: { sentAt: 'asc' } });
    // Read on this device (local state: never queued for sync).
    await db.chatMessage.updateMany({ where: { conversationKey: key, recipientMoodleUserId: user.moodleUserId, readAt: null }, data: { readAt: new Date() } });
    return msgs.map(chatDto);
  }

  async send(user: AuthUser, req: SendChatMessageRequest): Promise<ChatMessageDto> {
    const db = await this.db(user);
    const row = await db.$transaction(async (tx) => {
      const m = await tx.chatMessage.create({
        data: {
          id: randomUUID(),
          conversationKey: dmConversationKey(user.moodleUserId, req.recipientMoodleUserId),
          senderMoodleUserId: user.moodleUserId,
          recipientMoodleUserId: req.recipientMoodleUserId,
          body: req.body,
          syncStatus: 'PENDING_PUSH', // "en attente" until pushed (S9)
        },
      });
      await queueChange(tx, 'chat_message', m.id, 'upsert');
      return m;
    });
    this.sync.poke();
    return chatDto(row);
  }

  private async names(db: UserClient): Promise<Map<number, string>> {
    const people = await db.courseParticipant.findMany({ select: { moodleUserId: true, fullname: true } });
    return new Map(people.map((p) => [p.moodleUserId, p.fullname]));
  }
}

function chatDto(m: { id: string; conversationKey: string; senderMoodleUserId: number; recipientMoodleUserId: number; body: string; sentAt: Date; syncStatus: string; kind?: string; meta?: string | null }): ChatMessageDto {
  return {
    id: m.id, conversationKey: m.conversationKey, senderMoodleUserId: m.senderMoodleUserId, recipientMoodleUserId: m.recipientMoodleUserId,
    body: m.body, sentAt: m.sentAt.toISOString(), sync: syncOf(m.syncStatus),
    ...chatMessageExtras(m.kind, m.meta), // call lines and shared files (ADR-010)
  };
}

// ------------------------------------------------------------------ files (download on demand)

@Injectable()
export class LocalFiles extends LocalRepo implements FilesPort {
  constructor(
    @Inject(Databases) dbs: Databases,
    @Inject(SyncEngine) sync: SyncEngine,
    @Inject(CentralClient) private readonly central: CentralClient,
  ) {
    super(dbs, sync);
  }

  async list(user: AuthUser, courseId?: string): Promise<MediaFileDto[]> {
    const db = await this.db(user);
    const rows = await db.localFile.findMany({
      // A "page" module's generated index.html is read in the course, not a file to list.
      where: { NOT: { module: { modType: 'page' } }, ...(courseId ? { module: { courseId } } : {}) },
      include: { module: { include: { course: true } } },
      orderBy: { filename: 'asc' },
    });
    return rows.map(fileDto);
  }

  async download(user: AuthUser, id: string): Promise<MediaFileDto | null> {
    const db = await this.db(user);
    const f = await db.localFile.findUnique({ where: { id }, include: { module: { include: { course: true } } } });
    if (!f) return null;
    if (!f.localPath) {
      const data = await this.central.fileContent(await this.sync.centralAccessToken(user.id), id);
      const dir = this.dbs.filesDir(user.id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, id), data); // name by id: never trust a server-supplied file name as a path
      await db.localFile.update({ where: { id }, data: { localPath: id } });
    }
    return fileDto({ ...f, localPath: id });
  }

  async removeDownload(user: AuthUser, id: string): Promise<MediaFileDto | null> {
    const db = await this.db(user);
    const f = await db.localFile.findUnique({ where: { id }, include: { module: { include: { course: true } } } });
    if (!f) return null;
    if (f.localPath) {
      rmSync(path.join(this.dbs.filesDir(user.id), f.localPath), { force: true });
      await db.localFile.update({ where: { id }, data: { localPath: null } });
    }
    return fileDto({ ...f, localPath: null });
  }

  async content(user: AuthUser, id: string) {
    const db = await this.db(user);
    const f = await db.localFile.findUnique({ where: { id } });
    if (!f) return null;
    if (f.localPath) {
      return { filename: f.filename, mimeType: f.mimeType, data: readFileSync(path.join(this.dbs.filesDir(user.id), f.localPath)) };
    }
    try {
      // Not on the device: stream it through central if we are online, without keeping it.
      const data = await this.central.fileContent(await this.sync.centralAccessToken(user.id), id);
      return { filename: f.filename, mimeType: f.mimeType, data };
    } catch {
      return null;
    }
  }
}

function fileDto(f: { id: string; filename: string; mimeType: string | null; fileSize: number | null; localPath: string | null; module: { name: string; courseId: string; course: { title: string } } | null }): MediaFileDto {
  return {
    id: f.id, filename: f.filename, mimeType: f.mimeType, fileSize: f.fileSize,
    courseId: f.module?.courseId ?? null, courseTitle: f.module?.course.title ?? null, moduleName: f.module?.name ?? null,
    downloaded: !!f.localPath,
  };
}
