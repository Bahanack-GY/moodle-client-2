import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { ApiErrorCode, type AuthUser, type MoodleLinkState, type SyncPullResponse } from '@mc/types';
import { MoodleMirrorService } from '../mirror/moodle-mirror.service.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { displayNames } from '../domain/display-names.ts';
import { toRecord } from './sync-records.ts';

@Injectable()
export class SyncPullService {
  private readonly log = new Logger(SyncPullService.name);

  constructor(
    @Inject(MoodleMirrorService) private readonly mirror: MoodleMirrorService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  /**
   * 1. Refresh this user's Moodle mirror (best effort: if Moodle is down or the
   *    token expired, serve what we have and say so in `moodle`).
   * 2. Return rows changed since `since` + the full id set of server-owned
   *    entities so the client can drop what was deleted.
   */
  async pull(user: AuthUser, since: Date | null): Promise<SyncPullResponse> {
    const moodle = await this.refreshMirror(user);

    // Captured before reading: a row written while we read will be sent again
    // next time (the client's cursor is serverTime minus a safety delta) — harmless, upserts are idempotent.
    const serverTime = new Date();
    const userId = user.id;
    const changedLocal = since ? { localUpdatedAt: { gt: since } } : {};
    const changed = since ? { updatedAt: { gt: since } } : {};

    const [quizzes, quizAttempts] = await Promise.all([
      this.prisma.quiz.findMany({ where: { userId, ...changedLocal } }),
      this.prisma.quizAttempt.findMany({ where: { userId, ...changedLocal } }),
    ]);
    const [courses, sections, modules, files, participants, assignments, submissions, grades, events, chats] =
      await Promise.all([
        this.prisma.course.findMany({ where: { userId, ...changedLocal } }),
        this.prisma.section.findMany({ where: { userId, ...changedLocal } }),
        this.prisma.module.findMany({ where: { userId, ...changedLocal } }),
        this.prisma.moodleFile.findMany({ where: { userId, ...changed } }),
        this.prisma.courseParticipant.findMany({ where: { userId, ...changed } }),
        this.prisma.assignment.findMany({ where: { userId, ...changedLocal } }),
        // A student's own submissions; for a teacher, also the students' submissions they grade.
        this.prisma.assignmentSubmission.findMany({ where: { userId, ...changedLocal } }),
        this.prisma.grade.findMany({ where: { userId, ...changed } }),
        this.prisma.calendarEvent.findMany({ where: { userId, ...changedLocal } }),
        this.prisma.chatMessage.findMany({
          where: { OR: [{ senderUserId: userId }, { recipientMoodleUserId: user.moodleUserId }], ...changed },
          include: { sender: { select: { moodleUserId: true } } },
          orderBy: { sentAt: 'asc' },
        }),
      ]);

    const chatNames = await displayNames(this.prisma, userId, chats.flatMap((m) => [m.sender.moodleUserId, m.recipientMoodleUserId]));
    const ids = async (p: Promise<{ id: string }[]>) => (await p).map((r) => r.id);
    const select = { select: { id: true } } as const;
    const [courseIds, sectionIds, moduleIds, fileIds, participantIds, assignmentIds, submissionIds, gradeIds, eventIds] =
      await Promise.all([
        ids(this.prisma.course.findMany({ where: { userId }, ...select })),
        ids(this.prisma.section.findMany({ where: { userId }, ...select })),
        ids(this.prisma.module.findMany({ where: { userId }, ...select })),
        ids(this.prisma.moodleFile.findMany({ where: { userId }, ...select })),
        ids(this.prisma.courseParticipant.findMany({ where: { userId }, ...select })),
        ids(this.prisma.assignment.findMany({ where: { userId }, ...select })),
        ids(this.prisma.assignmentSubmission.findMany({ where: { userId }, ...select })),
        ids(this.prisma.grade.findMany({ where: { userId }, ...select })),
        ids(this.prisma.calendarEvent.findMany({ where: { userId }, ...select })),
      ]);

    return {
      serverTime: serverTime.toISOString(),
      moodle,
      changes: {
        course: courses.map(toRecord.course),
        section: sections.map(toRecord.section),
        module: modules.map(toRecord.module),
        file: files.map(toRecord.file),
        participant: participants.map(toRecord.participant),
        assignment: assignments.map(toRecord.assignment),
        assignment_submission: submissions.map(toRecord.assignment_submission),
        grade: grades.map(toRecord.grade),
        calendar_event: events.map(toRecord.calendar_event),
        chat_message: chats.map((m) => toRecord.chat_message(m, chatNames)),
        quiz: quizzes.map(toRecord.quiz),
        quiz_attempt: quizAttempts.map(toRecord.quiz_attempt),
      },
      // When Moodle could not be refreshed, these are still the last known sets.
      liveIds: {
        course: courseIds, section: sectionIds, module: moduleIds, file: fileIds, participant: participantIds,
        assignment: assignmentIds, assignment_submission: submissionIds, grade: gradeIds, calendar_event: eventIds,
        quiz: (await this.prisma.quiz.findMany({ where: { userId }, select: { id: true } })).map((q) => q.id),
      },
    };
  }

  private async refreshMirror(user: AuthUser): Promise<MoodleLinkState> {
    try {
      await this.mirror.refresh(user);
      return 'ok';
    } catch (err) {
      const code = err instanceof HttpException ? (err.getResponse() as { code?: string }).code : undefined;
      if (code === ApiErrorCode.MOODLE_REAUTH_REQUIRED) return 'reauth';
      if (code === ApiErrorCode.MOODLE_UNREACHABLE) return 'unreachable';
      // Any other Moodle error: serve the cache rather than failing the whole sync.
      this.log.warn(`Mirror refresh failed for ${user.username}: ${(err as Error).message}`);
      return 'unreachable';
    }
  }
}
