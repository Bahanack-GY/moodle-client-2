import type {
  AssignmentSubmission,
  Assignment,
  CalendarEvent,
  ChatMessage,
  Course,
  CourseParticipant,
  Grade,
  Module,
  MoodleFile,
  Quiz,
  QuizAttempt,
  Section,
} from '@mc/db/central';
import type { SyncRecord } from '@mc/types';

/**
 * Central row -> wire record. `data` holds exactly the fields the desktop's
 * local schema stores (see packages/db/prisma/local-user/schema.prisma), with
 * dates as ISO strings. `version` is the row's last-modified time.
 */
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const rec = (id: string, updated: Date, data: Record<string, unknown>): SyncRecord => ({ id, version: updated.toISOString(), data });

export const toRecord = {
  course: (c: Course) =>
    rec(c.id, c.localUpdatedAt, {
      serverId: c.serverId, title: c.title, shortName: c.shortName, summary: c.summary, categoryName: c.categoryName,
      startDate: iso(c.startDate), endDate: iso(c.endDate), visible: c.visible, imageUrl: c.imageUrl, format: c.format,
    }),
  section: (s: Section) =>
    rec(s.id, s.localUpdatedAt, {
      serverId: s.serverId, courseId: s.courseId, name: s.name, sectionIndex: s.sectionIndex, summary: s.summary, visible: s.visible,
    }),
  module: (m: Module) =>
    rec(m.id, m.localUpdatedAt, {
      serverId: m.serverId, courseId: m.courseId, sectionId: m.sectionId, name: m.name, modType: m.modType, instance: m.instance,
      sortOrder: m.sortOrder, visible: m.visible, description: m.description, externalUrl: m.externalUrl,
    }),
  file: (f: MoodleFile) =>
    rec(f.id, f.updatedAt, { moduleId: f.moduleId, filename: f.filename, filepath: f.filepath, mimeType: f.mimeType, fileSize: f.fileSize }),
  participant: (p: CourseParticipant) =>
    rec(p.id, p.updatedAt, {
      courseId: p.courseId, moodleUserId: p.moodleUserId, fullname: p.fullname, email: p.email,
      profileImageUrl: p.profileImageUrl, roles: JSON.stringify(p.roles),
    }),
  assignment: (a: Assignment) =>
    rec(a.id, a.localUpdatedAt, {
      serverId: a.serverId, courseId: a.courseId, name: a.name, intro: a.intro,
      allowSubmissionsFromDate: iso(a.allowSubmissionsFromDate), dueDate: iso(a.dueDate), cutoffDate: iso(a.cutoffDate),
      requiresText: a.requiresText, requiresFile: a.requiresFile, maxFiles: a.maxFiles, maxGrade: a.maxGrade,
    }),
  assignment_submission: (s: AssignmentSubmission) =>
    rec(s.id, s.localUpdatedAt, {
      serverId: s.serverId, assignmentId: s.assignmentId, moodleUserId: s.moodleUserId, attemptNumber: s.attemptNumber,
      submissionText: s.submissionText, state: s.state, grade: s.grade, gradedAt: iso(s.gradedAt), feedback: s.feedback,
      submittedFiles: s.submittedFiles,
    }),
  grade: (g: Grade) =>
    rec(g.id, g.updatedAt, {
      serverId: g.serverId, courseId: g.courseId, itemName: g.itemName, itemType: g.itemType, itemInstance: g.itemInstance,
      grade: g.grade, maxGrade: g.maxGrade, percentage: g.percentage, feedback: g.feedback,
    }),
  calendar_event: (e: CalendarEvent) =>
    rec(e.id, e.localUpdatedAt, {
      serverId: e.serverId, name: e.name, description: e.description, eventType: e.eventType,
      timeStart: e.timeStart.toISOString(), timeDuration: e.timeDuration, courseId: e.courseId,
      modName: e.modName, modInstance: e.modInstance,
    }),
  quiz: (q: Quiz) =>
    rec(q.id, q.localUpdatedAt, {
      serverId: q.serverId, courseId: q.courseId, name: q.name, intro: q.intro, allowOffline: q.allowOffline,
      timeLimit: q.timeLimit, maxGrade: q.maxGrade, sumGrades: q.sumGrades, timeClose: iso(q.timeClose),
    }),
  quiz_attempt: (a: QuizAttempt) =>
    rec(a.id, a.localUpdatedAt, {
      serverId: a.serverId, quizId: a.quizId, uniqueId: a.uniqueId, state: a.state, pages: a.pages,
      answers: a.answers, finishRequested: a.finishRequested, sumGrades: a.sumGrades,
    }),
  /** `names`: display names by Moodle user id (see domain/display-names.ts). */
  chat_message: (m: ChatMessage & { sender: { moodleUserId: number } }, names: Map<number, string>) =>
    rec(m.id, m.updatedAt, {
      conversationKey: m.conversationKey, senderMoodleUserId: m.sender.moodleUserId,
      recipientMoodleUserId: m.recipientMoodleUserId, body: m.body, sentAt: m.sentAt.toISOString(),
      senderName: names.get(m.sender.moodleUserId) ?? null, recipientName: names.get(m.recipientMoodleUserId) ?? null,
      // ADR-010: call lines and shared files. `meta` travels as a JSON string (a TEXT column on SQLite).
      kind: m.kind, meta: m.meta == null ? null : JSON.stringify(m.meta),
    }),
};

export function versionOf(row: { localUpdatedAt?: Date; updatedAt?: Date }): string {
  return (row.localUpdatedAt ?? row.updatedAt)!.toISOString();
}
