import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  TEACHER_ROLE_SHORTNAMES,
  type MoodleAssignment,
  type MoodleCalendarEvent,
  type MoodleClient,
  type MoodleSection,
  type MoodleSubmissionStatus,
  type MoodleUserCourse,
} from '@mc/moodle';
import type { AuthUser, CourseImportResult } from '@mc/types';
import { MoodleGateway } from '../moodle/moodle-gateway.service.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { submittedFilesJson } from '../sync/sync-push.service.ts';
import { diffRows, differs, type Incoming } from './reconcile.ts';
import { prefetch, settleAll } from './prefetch.ts';

export interface MirrorResult extends CourseImportResult {
  assignments: number;
  submissions: number;
  grades: number;
  events: number;
  participants: number;
  quizzes: number;
}

interface Session {
  client: MoodleClient;
  token: string;
  moodleUserId: number;
}

/**
 * Mirrors one user's view of Moodle into Postgres. Moodle owns this content
 * (server wins), so this is a reconcile: create what's new, update what
 * changed, delete what Moodle no longer returns — and leave identical rows
 * untouched so their version doesn't move (see reconcile.ts).
 *
 * Runs on every sync pull, on POST /courses/refresh, and for web clients when
 * their mirror is stale (MirrorFreshnessInterceptor). One run per user at a time.
 */
@Injectable()
export class MoodleMirrorService {
  private readonly log = new Logger(MoodleMirrorService.name);

  constructor(
    @Inject(MoodleGateway) private readonly moodle: MoodleGateway,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  /** In-flight refresh per user: a desktop pull and web requests share one mirror run. */
  private readonly inFlight = new Map<string, Promise<MirrorResult>>();

  refresh(user: AuthUser): Promise<MirrorResult> {
    const running = this.inFlight.get(user.id);
    if (running) return running;
    const run = this.runRefresh(user)
      .then(async (r) => {
        await this.prisma.user.update({ where: { id: user.id }, data: { lastMirroredAt: new Date() } });
        return r;
      })
      .finally(() => this.inFlight.delete(user.id));
    this.inFlight.set(user.id, run);
    return run;
  }

  /**
   * After the user changed Moodle (authoring): a mirror run that started before
   * the change may miss it, so wait for it and run a fresh one.
   */
  async refreshAfterWrite(user: AuthUser): Promise<MirrorResult> {
    const running = this.inFlight.get(user.id);
    if (running) await running.catch(() => undefined);
    return this.refresh(user);
  }

  /**
   * Other users' mirrors no longer reflect Moodle (e.g. a teacher added content):
   * their next read refreshes in the background, and a desktop's next pull
   * mirrors anyway. Users never mirrored are left alone.
   */
  async markStale(moodleUserIds: number[]): Promise<void> {
    if (!moodleUserIds.length) return;
    await this.prisma.user.updateMany({ where: { moodleUserId: { in: moodleUserIds }, lastMirroredAt: { not: null } }, data: { lastMirroredAt: new Date(0) } });
  }

  /**
   * Keeps the web client's data current without it having to ask: a user never
   * mirrored waits for the first mirror (bounded, like a desktop's first sync);
   * stale data is refreshed in the background and shows on the next request.
   */
  async ensureFresh(user: AuthUser, maxAgeMs: number, firstWaitMs = 25_000): Promise<void> {
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { lastMirroredAt: true } });
    const age = row?.lastMirroredAt ? Date.now() - row.lastMirroredAt.getTime() : Infinity;
    if (age < maxAgeMs) return;
    const run = this.refresh(user).catch((err: Error) => {
      this.log.warn(`Background mirror failed for ${user.username}: ${err.message}`);
    });
    // Marked stale by someone else's change (markStale, epoch 0): the user expects to
    // see that change now, so this request also waits for the run (shorter bound).
    const marked = row?.lastMirroredAt?.getTime() === 0;
    if (age === Infinity || marked) await Promise.race([run, new Promise((r) => setTimeout(r, marked ? 10_000 : firstWaitMs).unref())]);
  }

  private runRefresh(user: AuthUser): Promise<MirrorResult> {
    return this.moodle.run(user.id, async (s) => {
      const result: MirrorResult = {
        courses: 0, sections: 0, modules: 0, files: 0, removedCourses: 0,
        assignments: 0, submissions: 0, grades: 0, events: 0, participants: 0, quizzes: 0,
      };

      const { data: courses } = await s.client.getUserCourses(s.token, s.moodleUserId);
      // Fetch from Moodle in parallel (bounded); write to the DB one course at a time.
      const contentsOf = prefetch(courses.map((c) => c.id), (id) => s.client.getCourseContents(s.token, id));
      for (const mc of courses) {
        const { data: contents } = await contentsOf.get(mc.id)!;
        const c = await this.mirrorCourse(user.id, mc, contents);
        result.courses += 1;
        result.sections += c.sections;
        result.modules += c.modules;
        result.files += c.files;
      }
      const removed = await this.prisma.course.deleteMany({
        where: { userId: user.id, serverId: { notIn: courses.map((c) => c.id) } },
      });
      result.removedCourses = removed.count;

      // Moodle course id -> our course id
      const courseRows = await this.prisma.course.findMany({ where: { userId: user.id }, select: { id: true, serverId: true } });
      const courseIdOf = new Map(courseRows.map((c) => [c.serverId!, c.id]));
      const moodleCourseIds = courses.map((c) => c.id);

      // Independent parts (each writes its own tables) run side by side; submissions
      // depend on assignments, so that chain stays in order.
      await settleAll([
        this.mirrorParticipants(user.id, s, courseIdOf).then((n) => (result.participants = n)),
        (async () => {
          const assignments = moodleCourseIds.length
            ? (await s.client.getAssignments(s.token, moodleCourseIds)).data.courses.flatMap((c) => c.assignments)
            : [];
          result.assignments = await this.mirrorAssignments(user.id, assignments, courseIdOf);
          result.submissions = await this.mirrorOwnSubmissions(user.id, s, assignments);
          result.submissions += await this.mirrorStudentSubmissions(user.id, s, assignments, courseIdOf);
        })(),
        this.mirrorGrades(user.id, s, courseIdOf).then((n) => (result.grades = n)),
        this.mirrorEvents(user.id, s, moodleCourseIds, courseIdOf).then((n) => (result.events = n)),
        this.mirrorQuizzes(user.id, s, moodleCourseIds, courseIdOf).then((n) => (result.quizzes = n)),
      ]);
      return result;
    });
  }

  // ------------------------------------------------------------------ courses + contents

  private async mirrorCourse(userId: string, mc: MoodleUserCourse, contents: MoodleSection[]) {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const fields = courseFields(mc);
      const existing = await tx.course.findUnique({ where: { userId_serverId: { userId, serverId: mc.id } } });
      const course = !existing
        ? await tx.course.create({ data: { userId, serverId: mc.id, ...fields, lastSyncedAt: now } })
        : differs(existing, fields)
          ? await tx.course.update({ where: { id: existing.id }, data: { ...fields, lastSyncedAt: now } })
          : existing;

      // sections
      const sectionDiff = diffRows(
        await tx.section.findMany({ where: { userId, courseId: course.id } }),
        contents.map((ms) => ({
          serverId: ms.id,
          data: {
            name: ms.name || `Section ${ms.section ?? ''}`.trim(),
            sectionIndex: ms.section ?? 0,
            summary: ms.summary || null,
            visible: ms.visible !== 0,
          },
        })),
      );
      for (const c of sectionDiff.toCreate) await tx.section.create({ data: { userId, courseId: course.id, serverId: c.serverId, ...c.data, lastSyncedAt: now } });
      for (const u of sectionDiff.toUpdate) await tx.section.update({ where: { id: u.id }, data: { ...u.data, lastSyncedAt: now } });
      if (sectionDiff.toDelete.length) await tx.section.deleteMany({ where: { id: { in: sectionDiff.toDelete } } });
      const sectionIdOf = new Map(
        (await tx.section.findMany({ where: { userId, courseId: course.id }, select: { id: true, serverId: true } })).map((x) => [x.serverId!, x.id]),
      );

      // modules
      const incomingModules: Incoming<ModuleData>[] = contents.flatMap((ms) =>
        ms.modules.map((mm, i) => ({
          serverId: mm.id,
          data: {
            sectionId: sectionIdOf.get(ms.id) ?? null,
            name: mm.name,
            modType: mm.modname,
            instance: mm.instance ?? null,
            sortOrder: i,
            visible: mm.visible !== 0,
            description: mm.description || null,
            externalUrl: mm.modname === 'url' ? (mm.contents?.find((c) => c.type === 'url')?.fileurl ?? null) : null,
          },
        })),
      );
      const moduleDiff = diffRows(await tx.module.findMany({ where: { userId, courseId: course.id } }), incomingModules);
      for (const c of moduleDiff.toCreate) await tx.module.create({ data: { userId, courseId: course.id, serverId: c.serverId, ...c.data, lastSyncedAt: now } });
      for (const u of moduleDiff.toUpdate) await tx.module.update({ where: { id: u.id }, data: { ...u.data, lastSyncedAt: now } });
      if (moduleDiff.toDelete.length) await tx.module.deleteMany({ where: { id: { in: moduleDiff.toDelete } } });

      // files: no Moodle id, so key them by (module, path, name); replace only when the set changed
      let files = 0;
      const moduleIdOf = new Map(
        (await tx.module.findMany({ where: { userId, courseId: course.id }, select: { id: true, serverId: true } })).map((x) => [x.serverId!, x.id]),
      );
      for (const ms of contents) {
        for (const mm of ms.modules) {
          const moduleId = moduleIdOf.get(mm.id);
          if (!moduleId) continue;
          const want = (mm.contents ?? [])
            .filter((c) => c.type === 'file' && c.fileurl)
            .map((c) => ({
              filename: c.filename,
              filepath: c.filepath ?? '/',
              moodleUrl: c.fileurl!,
              mimeType: c.mimetype ?? guessMimeType(c.filename),
              fileSize: c.filesize ?? null,
              timemodified: c.timemodified ?? null,
            }));
          files += want.length;
          const have = await tx.moodleFile.findMany({ where: { moduleId }, orderBy: [{ filepath: 'asc' }, { filename: 'asc' }] });
          const key = (f: { filepath: string; filename: string; timemodified: number | null; fileSize: number | null; mimeType: string | null }) =>
            `${f.filepath}${f.filename}|${f.timemodified}|${f.fileSize}|${f.mimeType}`;
          const same = have.length === want.length && have.map(key).sort().join('\n') === want.map(key).sort().join('\n');
          if (!same) {
            await tx.moodleFile.deleteMany({ where: { moduleId } });
            if (want.length) await tx.moodleFile.createMany({ data: want.map((f) => ({ userId, moduleId, ...f })) });
          }
        }
      }

      return { sections: contents.length, modules: incomingModules.length, files };
    });
  }

  // ------------------------------------------------------------------ participants

  private async mirrorParticipants(userId: string, s: Session, courseIdOf: Map<number, string>) {
    let total = 0;
    const usersOf = prefetch([...courseIdOf.keys()], (id) => s.client.getEnrolledUsers(s.token, id));
    for (const [moodleCourseId, courseId] of courseIdOf) {
      let users;
      try {
        ({ data: users } = await usersOf.get(moodleCourseId)!);
      } catch (err) {
        // Not every role may list participants; that's not a sync failure.
        this.log.debug(`participants of course ${moodleCourseId} unavailable: ${(err as Error).message}`);
        continue;
      }
      total += users.length;
      const existing = await this.prisma.courseParticipant.findMany({ where: { courseId } });
      const diff = diffRows(
        existing.map((p) => ({ ...p, serverId: p.moodleUserId })),
        users.map((u) => ({
          serverId: u.id,
          data: {
            fullname: u.fullname,
            email: u.email ?? null,
            profileImageUrl: u.profileimageurl ?? null,
            roles: (u.roles ?? []).map((r) => r.shortname),
          },
        })),
      );
      for (const c of diff.toCreate) await this.prisma.courseParticipant.create({ data: { userId, courseId, moodleUserId: c.serverId, ...c.data } });
      for (const u of diff.toUpdate) await this.prisma.courseParticipant.update({ where: { id: u.id }, data: u.data });
      if (diff.toDelete.length) await this.prisma.courseParticipant.deleteMany({ where: { id: { in: diff.toDelete } } });
    }
    return total;
  }

  // ------------------------------------------------------------------ assignments

  private async mirrorAssignments(userId: string, assignments: MoodleAssignment[], courseIdOf: Map<number, string>) {
    const now = new Date();
    const cfg = (a: MoodleAssignment, plugin: string, name: string) =>
      a.configs.find((c) => c.subtype === 'assignsubmission' && c.plugin === plugin && c.name === name)?.value;
    const incoming = assignments
      .filter((a) => courseIdOf.has(a.course))
      .map((a) => ({
        serverId: a.id,
        data: {
          courseId: courseIdOf.get(a.course)!,
          name: a.name,
          intro: a.intro || null,
          allowSubmissionsFromDate: unixToDate(a.allowsubmissionsfromdate),
          dueDate: unixToDate(a.duedate),
          cutoffDate: unixToDate(a.cutoffdate),
          requiresText: cfg(a, 'onlinetext', 'enabled') === '1',
          requiresFile: cfg(a, 'file', 'enabled') === '1',
          maxFiles: Number(cfg(a, 'file', 'maxfilesubmissions') ?? 1),
          maxGrade: a.grade > 0 ? a.grade : 0,
          serverTimemodified: a.timemodified,
        },
      }));
    const diff = diffRows(await this.prisma.assignment.findMany({ where: { userId } }), incoming);
    for (const c of diff.toCreate) await this.prisma.assignment.create({ data: { userId, serverId: c.serverId, ...c.data, lastSyncedAt: now } });
    for (const u of diff.toUpdate) await this.prisma.assignment.update({ where: { id: u.id }, data: { ...u.data, lastSyncedAt: now } });
    if (diff.toDelete.length) await this.prisma.assignment.deleteMany({ where: { id: { in: diff.toDelete } } });
    return incoming.length;
  }

  /** The user's own submission per assignment (students). Teacher grading: Phase 3b. */
  private async mirrorOwnSubmissions(userId: string, s: Session, assignments: MoodleAssignment[]) {
    const now = new Date();
    const assignmentIdOf = new Map(
      (await this.prisma.assignment.findMany({ where: { userId }, select: { id: true, serverId: true } })).map((a) => [a.serverId!, a.id]),
    );
    const incoming: Incoming<SubmissionData>[] = [];
    const statusOf = prefetch(assignments.filter((a) => assignmentIdOf.has(a.id)).map((a) => a.id), (id) => s.client.getSubmissionStatus(s.token, id));
    for (const a of assignments) {
      const assignmentId = assignmentIdOf.get(a.id);
      if (!assignmentId) continue;
      let status: MoodleSubmissionStatus;
      try {
        ({ data: status } = await statusOf.get(a.id)!);
      } catch (err) {
        this.log.debug(`submission status for assign ${a.id} unavailable: ${(err as Error).message}`);
        continue;
      }
      const sub = status.lastattempt?.submission;
      if (!sub) continue;
      const text = sub.plugins?.find((p) => p.type === 'onlinetext')?.editorfields?.[0]?.text ?? '';
      if (sub.status === 'new' && !text) continue; // nothing submitted yet
      const graded = status.lastattempt?.gradingstatus === 'graded';
      const rawGrade = status.feedback?.grade?.grade;
      const feedbackText = status.feedback?.plugins?.find((p) => p.type === 'comments')?.editorfields?.[0]?.text ?? null;
      incoming.push({
        serverId: sub.id,
        data: {
          assignmentId,
          moodleUserId: s.moodleUserId,
          attemptNumber: sub.attemptnumber + 1,
          submissionText: text || null,
          state: graded ? 'GRADED' : sub.status === 'submitted' ? 'SUBMITTED' : 'DRAFT',
          grade: rawGrade !== null && rawGrade !== undefined && rawGrade !== '' ? Number(rawGrade) : null,
          feedback: feedbackText,
          serverTimemodified: sub.timemodified,
          submittedFiles: submittedFilesJson(sub.plugins),
          syncStatus: 'SYNCED',
        },
      });
    }
    // Only this user's own rows (a teacher's rows for students are handled by grading sync later).
    const existing = await this.prisma.assignmentSubmission.findMany({ where: { userId, moodleUserId: s.moodleUserId } });
    const diff = diffRows(existing, incoming);
    for (const c of diff.toCreate) await this.prisma.assignmentSubmission.create({ data: { userId, serverId: c.serverId, ...c.data, lastSyncedAt: now } });
    for (const u of diff.toUpdate) await this.prisma.assignmentSubmission.update({ where: { id: u.id }, data: { ...u.data, lastSyncedAt: now } });
    // Never delete submissions on a missing status read: an absent row may be a client draft in flight.
    return incoming.length;
  }

  /**
   * Teachers: every student's submission (and grade) in the courses they teach,
   * stored as rows owned by the teacher (moodleUserId = the student). Powers grading.
   */
  private async mirrorStudentSubmissions(userId: string, s: Session, assignments: MoodleAssignment[], courseIdOf: Map<number, string>) {
    const teaching = await this.prisma.courseParticipant.findMany({ where: { userId, moodleUserId: s.moodleUserId } });
    const taughtCourseIds = new Set(
      teaching.filter((p) => p.roles.some((r) => TEACHER_ROLE_SHORTNAMES.has(r))).map((p) => p.courseId),
    );
    const taught = assignments.filter((a) => taughtCourseIds.has(courseIdOf.get(a.course) ?? ''));
    if (taught.length === 0) return 0;

    const ids = taught.map((a) => a.id);
    const { data: subs } = await s.client.getSubmissions(s.token, ids);
    const { data: grades } = await s.client.getAssignGrades(s.token, ids);
    const gradeOf = new Map<string, number>();
    for (const a of grades.assignments ?? []) {
      for (const g of a.grades) {
        const v = Number(g.grade);
        if (Number.isFinite(v) && v >= 0) gradeOf.set(`${a.assignmentid}:${g.userid}`, v); // Moodle uses -1 for "not graded"
      }
    }
    const assignmentIdOf = new Map(
      (await this.prisma.assignment.findMany({ where: { userId, serverId: { in: ids } }, select: { id: true, serverId: true } })).map((a) => [a.serverId!, a.id]),
    );
    const now = new Date();
    const incoming: Incoming<SubmissionData>[] = [];
    for (const a of subs.assignments ?? []) {
      const assignmentId = assignmentIdOf.get(a.assignmentid);
      if (!assignmentId) continue;
      for (const sub of a.submissions) {
        if (sub.userid === s.moodleUserId || sub.status === 'new') continue;
        const grade = gradeOf.get(`${a.assignmentid}:${sub.userid}`) ?? null;
        incoming.push({
          serverId: sub.id,
          data: {
            assignmentId,
            moodleUserId: sub.userid,
            attemptNumber: sub.attemptnumber + 1,
            submissionText: sub.plugins?.find((p) => p.type === 'onlinetext')?.editorfields?.[0]?.text || null,
            state: grade !== null ? 'GRADED' : sub.status === 'submitted' ? 'SUBMITTED' : 'DRAFT',
            grade,
            feedback: null, // comments are written by the teacher here; Moodle's copy isn't re-read per student
            serverTimemodified: sub.timemodified,
            submittedFiles: submittedFilesJson(sub.plugins),
            syncStatus: 'SYNCED',
          },
        });
      }
    }
    const existing = await this.prisma.assignmentSubmission.findMany({
      where: { userId, moodleUserId: { not: s.moodleUserId }, assignmentId: { in: [...assignmentIdOf.values()] } },
    });
    // Keep the teacher's own feedback text: Moodle's comment isn't re-read, so don't overwrite it with null.
    const diff = diffRows(existing, incoming.map((i) => {
      const prev = existing.find((e) => e.serverId === i.serverId);
      return prev?.feedback ? { ...i, data: { ...i.data, feedback: prev.feedback } } : i;
    }));
    for (const c of diff.toCreate) await this.prisma.assignmentSubmission.create({ data: { userId, serverId: c.serverId, ...c.data, lastSyncedAt: now } });
    for (const u of diff.toUpdate) await this.prisma.assignmentSubmission.update({ where: { id: u.id }, data: { ...u.data, lastSyncedAt: now } });
    if (diff.toDelete.length) await this.prisma.assignmentSubmission.deleteMany({ where: { id: { in: diff.toDelete } } });
    return incoming.length;
  }

  // ------------------------------------------------------------------ grades

  private async mirrorGrades(userId: string, s: Session, courseIdOf: Map<number, string>) {
    const now = new Date();
    const incoming: Incoming<GradeData>[] = [];
    let reachedAll = true;
    const itemsOf = prefetch([...courseIdOf.keys()], (id) => s.client.getGradeItems(s.token, id, s.moodleUserId));
    for (const [moodleCourseId, courseId] of courseIdOf) {
      try {
        const { data } = await itemsOf.get(moodleCourseId)!;
        for (const item of data.usergrades[0]?.gradeitems ?? []) {
          incoming.push({
            serverId: item.id,
            data: {
              courseId,
              itemName: item.itemname ?? (item.itemtype === 'course' ? 'Total du cours' : 'Élément'),
              itemType: item.itemmodule ?? item.itemtype,
              itemInstance: item.iteminstance ?? null,
              grade: item.graderaw ?? null,
              maxGrade: item.grademax ?? null,
              percentage: parsePercent(item.percentageformatted),
              feedback: item.feedback || null,
            },
          });
        }
      } catch (err) {
        reachedAll = false; // e.g. teachers have no user grade report
        this.log.debug(`grades of course ${moodleCourseId} unavailable: ${(err as Error).message}`);
      }
    }
    const diff = diffRows(await this.prisma.grade.findMany({ where: { userId } }), incoming);
    for (const c of diff.toCreate) await this.prisma.grade.create({ data: { userId, serverId: c.serverId, ...c.data, lastSyncedAt: now } });
    for (const u of diff.toUpdate) await this.prisma.grade.update({ where: { id: u.id }, data: { ...u.data, lastSyncedAt: now } });
    // Only prune when every course answered; otherwise a transient failure would wipe grades.
    if (reachedAll && diff.toDelete.length) await this.prisma.grade.deleteMany({ where: { id: { in: diff.toDelete } } });
    return incoming.length;
  }

  // ------------------------------------------------------------------ quizzes (ADR-006)

  private async mirrorQuizzes(userId: string, s: Session, moodleCourseIds: number[], courseIdOf: Map<number, string>) {
    if (!moodleCourseIds.length) return 0;
    const now = new Date();
    const { data } = await s.client.getQuizzes(s.token, moodleCourseIds);
    const incoming = data.quizzes
      .filter((q) => courseIdOf.has(q.course))
      .map((q) => ({
        serverId: q.id,
        data: {
          courseId: courseIdOf.get(q.course)!,
          name: q.name,
          intro: q.intro || null,
          allowOffline: q.allowofflineattempts === 1,
          timeLimit: q.timelimit,
          maxGrade: q.grade,
          sumGrades: q.sumgrades,
          timeClose: unixToDate(q.timeclose),
        },
      }));
    const diff = diffRows(await this.prisma.quiz.findMany({ where: { userId } }), incoming);
    for (const c of diff.toCreate) await this.prisma.quiz.create({ data: { userId, serverId: c.serverId, ...c.data, lastSyncedAt: now } });
    for (const u of diff.toUpdate) await this.prisma.quiz.update({ where: { id: u.id }, data: { ...u.data, lastSyncedAt: now } });
    if (diff.toDelete.length) await this.prisma.quiz.deleteMany({ where: { id: { in: diff.toDelete } } });

    // Attempts made through the app: refresh their state (e.g. finished from another device).
    const open = await this.prisma.quizAttempt.findMany({ where: { userId, state: 'inprogress' }, include: { quiz: true } });
    for (const a of open) {
      if (!a.quiz.serverId || !a.serverId) continue;
      const attempts = (await s.client.getUserQuizAttempts(s.token, a.quiz.serverId, 'all')).data.attempts;
      const m = attempts.find((x) => x.id === a.serverId);
      if (m && (m.state !== a.state || m.sumgrades !== a.sumGrades)) {
        await this.prisma.quizAttempt.update({ where: { id: a.id }, data: { state: m.state, sumGrades: m.sumgrades, lastSyncedAt: now } });
      }
    }
    return incoming.length;
  }

  // ------------------------------------------------------------------ calendar

  private async mirrorEvents(userId: string, s: Session, moodleCourseIds: number[], courseIdOf: Map<number, string>) {
    const now = new Date();
    const { data } = await s.client.getCalendarEvents(s.token, moodleCourseIds);
    const incoming = data.events.map((e: MoodleCalendarEvent) => ({
      serverId: e.id,
      data: {
        name: e.name,
        description: e.description || null,
        eventType: e.eventtype,
        timeStart: new Date(e.timestart * 1000),
        timeDuration: e.timeduration,
        courseId: courseIdOf.get(e.courseid) ?? null,
        modName: e.modulename || null,
        modInstance: e.instance ?? null,
        serverTimemodified: e.timemodified,
        isDeleted: false,
        syncStatus: 'SYNCED' as const,
      },
    }));
    const diff = diffRows(await this.prisma.calendarEvent.findMany({ where: { userId } }), incoming);
    for (const c of diff.toCreate) await this.prisma.calendarEvent.create({ data: { userId, serverId: c.serverId, ...c.data, lastSyncedAt: now } });
    for (const u of diff.toUpdate) await this.prisma.calendarEvent.update({ where: { id: u.id }, data: { ...u.data, lastSyncedAt: now } });
    if (diff.toDelete.length) await this.prisma.calendarEvent.deleteMany({ where: { id: { in: diff.toDelete } } });
    return incoming.length;
  }
}

interface ModuleData {
  sectionId: string | null;
  name: string;
  modType: string;
  instance: number | null;
  sortOrder: number;
  visible: boolean;
  description: string | null;
  externalUrl: string | null;
}

interface SubmissionData {
  assignmentId: string;
  moodleUserId: number;
  attemptNumber: number;
  submissionText: string | null;
  state: 'DRAFT' | 'SUBMITTED' | 'GRADED';
  grade: number | null;
  feedback: string | null;
  serverTimemodified: number;
  submittedFiles?: string | null;
  syncStatus: 'SYNCED';
}

interface GradeData {
  courseId: string;
  itemName: string;
  itemType: string;
  itemInstance: number | null;
  grade: number | null;
  maxGrade: number | null;
  percentage: number | null;
  feedback: string | null;
}

function courseFields(mc: MoodleUserCourse) {
  return {
    title: mc.fullname,
    shortName: mc.shortname || null,
    summary: mc.summary || null,
    categoryId: mc.category ?? null,
    startDate: unixToDate(mc.startdate),
    endDate: unixToDate(mc.enddate),
    visible: mc.visible !== 0,
    format: mc.format ?? null,
    imageUrl: mc.courseimage ?? null,
    serverTimemodified: mc.timemodified ?? null,
  };
}

function unixToDate(s: number | undefined | null): Date | null {
  return s ? new Date(s * 1000) : null;
}

/** "85.00 %" / "85,00 %" -> 85; "-" -> null */
function parsePercent(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v.replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && /\d/.test(v) ? n : null;
}

/**
 * Moodle gives no mimetype for some contents, notably a "page" module's
 * generated index.html: without one it would be served as a download.
 */
export function guessMimeType(filename: string): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase();
  return ext === 'html' || ext === 'htm' ? 'text/html' : null;
}
