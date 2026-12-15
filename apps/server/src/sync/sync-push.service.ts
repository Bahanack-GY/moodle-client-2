import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { resolve } from '@mc/sync';
import { MoodleApiError, TEACHER_ROLE_SHORTNAMES } from '@mc/moodle';
import { causeOf } from '../common/api-error.ts';
import {
  ApiErrorCode,
  dmConversationKey,
  type AuthUser,
  type MoodleLinkState,
  type SyncChange,
  type SyncPushResponse,
  type SyncPushResult,
} from '@mc/types';
import { MoodleGateway, type MoodleSession } from '../moodle/moodle-gateway.service.ts';
import { RealtimeService } from '../realtime/realtime.service.ts';
import { QuizAttemptsService } from '../quiz/quiz-attempts.service.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { toRecord, versionOf } from './sync-records.ts';

/** Thrown inside a handler to stop calling Moodle for the rest of this push. */
class MoodleLinkDown extends Error {
  constructor(readonly state: Exclude<MoodleLinkState, 'ok'>) {
    super(state);
  }
}

/**
 * Applies client changes. Every handler is idempotent on the record id (ids
 * are client-generated UUIDs), so replaying a push after a network cut is
 * safe (S7). Conflicts follow the ownership table in @mc/sync (S12).
 */
@Injectable()
export class SyncPushService {
  private readonly log = new Logger(SyncPushService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MoodleGateway) private readonly moodle: MoodleGateway,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(QuizAttemptsService) private readonly quizAttempts: QuizAttemptsService,
  ) {}

  async push(user: AuthUser, changes: SyncChange[]): Promise<SyncPushResponse> {
    const results: SyncPushResult[] = [];
    let link: MoodleLinkState = 'ok';

    for (const change of changes) {
      const needsMoodle = change.entity !== 'chat_message';
      if (needsMoodle && link !== 'ok') {
        results.push({ entity: change.entity, id: change.id, status: 'retry', message: `Moodle ${link}` });
        continue;
      }
      try {
        results.push(await this.apply(user, change));
      } catch (err) {
        const moodleRefusal = causeOf(err);
        if (err instanceof MoodleLinkDown) {
          link = err.state;
          results.push({ entity: change.entity, id: change.id, status: 'retry', message: `Moodle ${link}` });
        } else if (moodleRefusal instanceof MoodleApiError) {
          // Moodle answered "no" (e.g. submissions closed): permanent, the user is told; retrying can't help.
          results.push({ entity: change.entity, id: change.id, status: 'rejected', message: moodleRefusal.message });
        } else {
          this.log.error(`push ${change.entity}/${change.id} failed`, err as Error);
          results.push({ entity: change.entity, id: change.id, status: 'retry', message: 'Server error, will retry' });
        }
      }
    }
    return { results, moodle: link };
  }

  private apply(user: AuthUser, c: SyncChange): Promise<SyncPushResult> {
    switch (c.entity) {
      case 'chat_message':
        return this.chat(user, c);
      case 'calendar_event':
        return this.event(user, c);
      case 'assignment_submission':
        return this.submission(user, c);
      case 'submission_grade':
        return this.grade(user, c);
      case 'quiz_attempt':
        return this.quizAttempts.submit(user, c, (fn) => this.onMoodle(user, fn));
    }
  }

  // ------------------------------------------------------------------ grading (teacher; server-owned: server wins)

  private async grade(user: AuthUser, c: SyncChange): Promise<SyncPushResult> {
    const base = { entity: c.entity, id: c.id };
    if (c.op === 'delete') return { ...base, status: 'rejected', message: 'Grades cannot be deleted here' };
    const sub = await this.prisma.assignmentSubmission.findFirst({ where: { id: c.id, userId: user.id }, include: { assignment: true } });
    if (!sub || sub.moodleUserId === user.moodleUserId || !sub.assignment.serverId) {
      return { ...base, status: 'rejected', message: 'Unknown submission' };
    }
    if (c.baseVersion && versionOf(sub) !== c.baseVersion) {
      return { ...base, status: 'conflict', serverCopy: toRecord.assignment_submission(sub), message: resolve('submission_grade').message };
    }
    const d = c.data ?? {};
    const grade = typeof d.grade === 'number' && Number.isFinite(d.grade) ? d.grade : null;
    const feedback = typeof d.feedback === 'string' ? d.feedback.slice(0, 20_000) : '';
    if (grade === null || grade < 0 || grade > sub.assignment.maxGrade) {
      return { ...base, status: 'rejected', message: `Grade must be between 0 and ${sub.assignment.maxGrade}` };
    }
    if (sub.grade === grade && (sub.feedback ?? '') === feedback) {
      return { ...base, status: 'applied', version: versionOf(sub) }; // replay (S7)
    }
    await this.onMoodle(user, (s) => s.client.saveGrade(s.token, sub.assignment.serverId!, sub.moodleUserId, grade, feedback));
    const row = await this.prisma.assignmentSubmission.update({
      where: { id: sub.id },
      data: { grade, feedback, gradedAt: new Date(), state: 'GRADED', syncStatus: 'SYNCED', lastSyncedAt: new Date() },
    });
    await this.markMirrorStale([sub.moodleUserId]); // the student's next read fetches the grade
    return { ...base, status: 'applied', version: versionOf(row) };
  }

  // ------------------------------------------------------------------ chat (no Moodle involved)

  private async chat(user: AuthUser, c: SyncChange): Promise<SyncPushResult> {
    const base = { entity: c.entity, id: c.id };
    if (c.op === 'delete') return { ...base, status: 'rejected', message: 'Messages cannot be deleted' };
    const d = c.data ?? {};
    const body = str(d.body, 4000);
    const recipient = int(d.recipientMoodleUserId);
    if (!body || recipient === null) return { ...base, status: 'rejected', message: 'Invalid message' };
    // The key is derived here, never taken from the client: a wrong client key
    // would split one conversation in two (the reply lands in the real one).
    const conversationKey = dmConversationKey(user.moodleUserId, recipient);

    const existing = await this.prisma.chatMessage.findUnique({ where: { id: c.id } });
    if (existing) {
      // Replay of an already-delivered message (S7): accept, don't duplicate. Never touch others' messages.
      if (existing.senderUserId !== user.id) return { ...base, status: 'rejected', message: 'Not your message' };
      return { ...base, status: 'applied', version: versionOf(existing) };
    }
    const row = await this.prisma.chatMessage.create({
      data: {
        id: c.id,
        senderUserId: user.id,
        recipientMoodleUserId: recipient,
        conversationKey,
        body,
        sentAt: date(d.sentAt) ?? new Date(),
      },
    });
    // Realtime fan-out (best effort, not awaited): online recipients see it instantly.
    void this.realtime.deliverChat({
      id: row.id, conversationKey, senderMoodleUserId: user.moodleUserId, recipientMoodleUserId: recipient,
      body, sentAt: row.sentAt.toISOString(), sync: 'synced',
    });
    return { ...base, status: 'applied', version: versionOf(row) };
  }

  // ------------------------------------------------------------------ calendar (server-owned: server wins)

  private async event(user: AuthUser, c: SyncChange): Promise<SyncPushResult> {
    const base = { entity: c.entity, id: c.id };
    const existing = await this.prisma.calendarEvent.findFirst({ where: { id: c.id, userId: user.id } });

    if (existing && existing.eventType !== 'user') {
      return { ...base, status: 'rejected', message: 'Only personal events can be changed' };
    }
    if (existing && c.baseVersion && versionOf(existing) !== c.baseVersion) {
      const r = resolve('calendar_event'); // SERVER wins
      return { ...base, status: 'conflict', serverCopy: toRecord.calendar_event(existing), message: r.message };
    }

    if (c.op === 'delete') {
      if (!existing) return { ...base, status: 'applied' }; // already gone: idempotent
      if (existing.serverId) await this.onMoodle(user, (s) => s.client.deleteEvent(s.token, existing.serverId!));
      await this.prisma.calendarEvent.delete({ where: { id: existing.id } });
      return { ...base, status: 'applied' };
    }

    const d = c.data ?? {};
    const name = str(d.name, 255);
    const timeStart = date(d.timeStart);
    const timeDuration = int(d.timeDuration) ?? 0;
    const description = str(d.description, 10_000) ?? '';
    if (!name || !timeStart || timeDuration < 0) return { ...base, status: 'rejected', message: 'Invalid event' };

    // Replay of a change already applied (response lost in a network cut, S7): nothing to do.
    if (
      existing &&
      existing.name === name &&
      (existing.description ?? '') === description &&
      existing.timeStart.getTime() === timeStart.getTime() &&
      existing.timeDuration === timeDuration
    ) {
      return { ...base, status: 'applied', version: versionOf(existing), serverId: existing.serverId };
    }

    // Moodle's mobile API has no "update event": replace it (delete + create).
    if (existing?.serverId) await this.onMoodle(user, (s) => s.client.deleteEvent(s.token, existing.serverId!));
    const created = await this.onMoodle(user, (s) =>
      s.client.createUserEvent(s.token, { name, description, timestart: Math.floor(timeStart.getTime() / 1000), timeduration: timeDuration }),
    );
    const serverId = created.data.events[0]?.id ?? null;
    const fields = { name, description, eventType: 'user', timeStart, timeDuration, serverId, isDeleted: false, syncStatus: 'SYNCED' as const, lastSyncedAt: new Date() };
    const row = existing
      ? await this.prisma.calendarEvent.update({ where: { id: existing.id }, data: fields })
      : await this.prisma.calendarEvent.create({ data: { id: c.id, userId: user.id, ...fields } });
    return { ...base, status: 'applied', version: versionOf(row), serverId };
  }

  // ------------------------------------------------------------------ submissions (client-owned: client wins)

  private async submission(user: AuthUser, c: SyncChange): Promise<SyncPushResult> {
    const base = { entity: c.entity, id: c.id };
    if (c.op === 'delete') return { ...base, status: 'rejected', message: 'Submissions cannot be deleted' };
    const d = c.data ?? {};
    const assignmentId = str(d.assignmentId, 64);
    const state: 'SUBMITTED' | 'DRAFT' | null = d.state === 'SUBMITTED' ? 'SUBMITTED' : d.state === 'DRAFT' ? 'DRAFT' : null;
    const text = typeof d.submissionText === 'string' ? d.submissionText.slice(0, 200_000) : '';
    if (!assignmentId || !state) return { ...base, status: 'rejected', message: 'Invalid submission' };

    const assignment = await this.prisma.assignment.findFirst({ where: { id: assignmentId, userId: user.id } });
    if (!assignment?.serverId) return { ...base, status: 'rejected', message: 'Unknown assignment' };

    // Client-owned: we apply even if central changed meanwhile, but tell the user (S12).
    const existing = await this.prisma.assignmentSubmission.findFirst({ where: { id: c.id, userId: user.id } });
    const overwrote = !!existing && !!c.baseVersion && versionOf(existing) !== c.baseVersion;

    // Files: the client uploaded their bytes first (PUT /sync/uploads/:id). The list is the FULL desired set.
    const fileIds = Array.isArray(d.fileIds) ? d.fileIds.filter((x): x is string => typeof x === 'string').slice(0, 20) : null;
    let draftItemId: number | undefined;
    if (fileIds && fileIds.length) {
      const uploads = await this.prisma.submissionUpload.findMany({ where: { userId: user.id, id: { in: fileIds } } });
      const missing = fileIds.filter((id) => !uploads.some((u) => u.id === id));
      if (missing.length) return { ...base, status: 'retry', message: `UPLOAD_MISSING:${missing.join(',')}` };
      const ordered = fileIds.map((id) => uploads.find((u) => u.id === id)!);
      draftItemId = await this.onMoodle(user, (s) =>
        s.client.uploadDraftFiles(s.token, ordered.map((u) => ({ filename: u.filename, mimeType: u.mimeType, data: u.data }))),
      );
    }

    const saved = await this.onMoodle(user, (s) => s.client.saveOnlineTextSubmission(s.token, assignment.serverId!, text, draftItemId));
    const warning = firstWarning(saved.data);
    if (warning) return { ...base, status: 'rejected', message: warning };
    if (state === 'SUBMITTED') {
      const submitted = await this.onMoodle(user, (s) => s.client.submitForGrading(s.token, assignment.serverId!));
      const w = firstWarning(submitted.data);
      if (w) return { ...base, status: 'rejected', message: w };
    }
    const status = await this.onMoodle(user, (s) => s.client.getSubmissionStatus(s.token, assignment.serverId!));
    const sub = status.data.lastattempt?.submission;
    const serverId = sub?.id ?? null;
    if (fileIds?.length) await this.prisma.submissionUpload.deleteMany({ where: { userId: user.id, id: { in: fileIds } } });

    // One submission per user per assignment in Moodle: drop any other row we mirrored for it.
    await this.prisma.assignmentSubmission.deleteMany({
      where: { userId: user.id, assignmentId, moodleUserId: user.moodleUserId, id: { not: c.id } },
    });
    const fields = {
      assignmentId,
      moodleUserId: user.moodleUserId,
      submissionText: text,
      state,
      serverId,
      attemptNumber: (sub?.attemptnumber ?? 0) + 1,
      serverTimemodified: sub?.timemodified ?? null,
      submittedFiles: submittedFilesJson(sub?.plugins),
      syncStatus: 'SYNCED' as const,
      lastSyncedAt: new Date(),
    };
    const row = existing
      ? await this.prisma.assignmentSubmission.update({ where: { id: existing.id }, data: fields })
      : await this.prisma.assignmentSubmission.create({ data: { id: c.id, userId: user.id, ...fields } });
    if (state === 'SUBMITTED') {
      // The course's teachers see the new copy on their next read, not minutes later.
      const teachers = await this.prisma.courseParticipant.findMany({
        where: { userId: user.id, courseId: assignment.courseId, roles: { hasSome: [...TEACHER_ROLE_SHORTNAMES] } },
        select: { moodleUserId: true },
      });
      await this.markMirrorStale(teachers.map((t) => t.moodleUserId));
    }
    return {
      ...base,
      status: 'applied',
      version: versionOf(row),
      serverId,
      message: overwrote ? resolve('assignment_submission').message : undefined,
    };
  }

  /**
   * Another user's mirror no longer reflects Moodle (e.g. a new submission for a
   * teacher): make it stale so their next read refreshes it in the background.
   * Users never mirrored are left alone (their first read mirrors anyway).
   */
  private async markMirrorStale(moodleUserIds: number[]): Promise<void> {
    if (!moodleUserIds.length) return;
    await this.prisma.user.updateMany({ where: { moodleUserId: { in: moodleUserIds }, lastMirroredAt: { not: null } }, data: { lastMirroredAt: new Date(0) } });
  }

  /** Run a Moodle call; a dead link aborts the rest of the push's Moodle work. */
  private async onMoodle<T>(user: AuthUser, fn: (s: MoodleSession) => Promise<T>): Promise<T> {
    try {
      return await this.moodle.run(user.id, fn);
    } catch (err) {
      const code = err instanceof HttpException ? (err.getResponse() as { code?: string }).code : undefined;
      if (code === ApiErrorCode.MOODLE_REAUTH_REQUIRED) throw new MoodleLinkDown('reauth');
      if (code === ApiErrorCode.MOODLE_UNREACHABLE) throw new MoodleLinkDown('unreachable');
      throw err;
    }
  }
}

/** Files Moodle holds for a submission, as compact JSON for clients (no URLs: they need a token). */
export function submittedFilesJson(
  plugins: { type: string; fileareas?: { files?: { filename: string; filesize: number; mimetype: string }[] }[] }[] | undefined,
): string | null {
  const files = plugins?.find((p) => p.type === 'file')?.fileareas?.flatMap((a) => a.files ?? []) ?? [];
  return files.length ? JSON.stringify(files.map((f) => ({ filename: f.filename, filesize: f.filesize, mimetype: f.mimetype }))) : null;
}

function str(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : null;
}
function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) ? v : null;
}
function date(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
/** Moodle returns warnings (HTTP 200) when it refuses a submission. */
function firstWarning(data: unknown): string | null {
  if (!Array.isArray(data) || data.length === 0) return null;
  const w = data[0] as { message?: string; item?: string };
  return w.message ?? w.item ?? 'Moodle refused the submission';
}
