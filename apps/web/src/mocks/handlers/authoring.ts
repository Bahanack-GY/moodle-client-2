/**
 * Teacher authoring (ADR-011), mocked on the in-memory course tree:
 *   GET    /authoring/status
 *   POST   /authoring/courses/:id/sections      PATCH/DELETE /authoring/sections/:id
 *   POST   /authoring/courses/:id/contents      POST /authoring/courses/:id/files (multipart)
 *   PATCH  /authoring/modules/:id               DELETE /authoring/modules/:id
 *   POST   /authoring/courses/:id/quizzes       GET/PUT /authoring/quizzes/:moduleId
 *   POST   /authoring/courses/:id/assignments   GET/PUT /authoring/assignments/:moduleId (ADR-015)
 * Teachers of the course (and admins) only; offline desktop -> CENTRAL_UNREACHABLE.
 */
import {
  ApiErrorCode,
  UserRole,
  assignmentIssues,
  escapeHtml,
  htmlToPlain,
  plainToHtml,
  quizDraftProblems,
  quizIssues,
  type AssignmentDraftDto,
  type AssignmentEditorDto,
  type CreateAssignmentRequest,
  type CreateContentRequest,
  type CreateQuizRequest,
  type ModuleDto,
  type QuizDraftDto,
  type QuizEditorDto,
  type SectionDto,
} from '@mc/types';
import { db, scenario, type MockDb } from '../db.ts';
import { error, HttpResponse, isLocalTier, jsonBody, route, type MockRoute } from '../http.ts';
import { TEACHER_COURSE_IDS, type MockUser } from '../data/seed.ts';
import { multichoiceHtml, trueFalseHtml, type MockQuiz } from '../data/quizzes.ts';
import { findMockQuizByName, mockQuizAttempted, removeMockQuiz, upsertMockQuiz } from './quizzes.ts';
import type { AssignmentView, CourseDetail } from '../../api/types.ts';

export function canEditCourse(user: MockUser, courseId: string): boolean {
  if (user.role === UserRole.ADMIN || user.role === UserRole.SUPERADMIN) return true;
  return user.role === UserRole.TEACHER && TEACHER_COURSE_IDS.includes(courseId);
}

interface AuthoringState {
  seq: number;
  /** moduleId -> editor copy of the quiz */
  quizzes: Map<string, QuizEditorDto & { quizId: string }>;
}
const states = new WeakMap<MockDb, AuthoringState>();
function st(): AuthoringState {
  let s = states.get(db);
  if (!s) {
    s = { seq: 0, quizzes: new Map() };
    states.set(db, s);
  }
  return s;
}

/** Common guard: offline desktop, role, course. */
function guard(user: MockUser, request: Request, courseId?: string): Response | null {
  if (isLocalTier(request) && scenario.syncPhase === 'offline') return error(503, ApiErrorCode.CENTRAL_UNREACHABLE, 'Central server unreachable');
  if (user.role === UserRole.STUDENT) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
  if (courseId && !canEditCourse(user, courseId)) return error(403, ApiErrorCode.FORBIDDEN, 'Only this course’s teachers can change it');
  return null;
}

function findSection(id: string): { course: CourseDetail; section: SectionDto } | null {
  for (const course of db.courses) {
    const section = course.sections.find((s) => s.id === id);
    if (section) return { course, section };
  }
  return null;
}

function findModule(id: string): { course: CourseDetail; section: SectionDto; module: ModuleDto } | null {
  for (const course of db.courses) {
    for (const section of course.sections) {
      const module = section.modules.find((m) => m.id === id);
      if (module) return { course, section, module };
    }
  }
  return null;
}

function newModule(m: Partial<ModuleDto> & { name: string; modType: string }): ModuleDto {
  const s = st();
  s.seq += 1;
  return { id: `m-new-${s.seq}`, serverId: 90_000 + s.seq, visible: true, description: null, externalUrl: null, files: [], ...m };
}

const ok = (courseId: string, moodleId: number, status = 200) => HttpResponse.json({ courseId, moodleId }, { status });

function shortHtml(uniqueid: number, slot: number, text: string): string {
  const n = `q${uniqueid}:${slot}_answer`;
  return `<div class="que shortanswer deferredfeedback notyetanswered"><div class="content"><div class="formulation clearfix"><input type="hidden" name="q${uniqueid}:${slot}_:sequencecheck" value="1"><div class="qtext"><p>${escapeHtml(text)}</p></div><div class="ablock"><label for="${n}">Réponse</label> <input type="text" name="${n}" id="${n}" size="30"></div></div></div></div>`;
}

/** The student-side quiz built from the editor copy (pages + answer key). */
function toMockQuiz(id: string, course: CourseDetail, d: QuizDraftDto): MockQuiz {
  const uniqueid = 500 + st().seq;
  const key: Record<string, string> = {};
  const pages = d.questions.map((q, i) => {
    const slot = i + 1;
    const name = `q${uniqueid}:${slot}_answer`;
    let html: string;
    if (q.type === 'truefalse') {
      html = trueFalseHtml(uniqueid, slot, escapeHtml(q.text));
      key[name] = q.trueIsCorrect === false ? '0' : '1';
    } else if (q.type === 'multichoice') {
      html = multichoiceHtml(uniqueid, slot, escapeHtml(q.text), q.answers.map((a) => escapeHtml(a.text)));
      key[name] = String(Math.max(0, q.answers.findIndex((a) => a.correct)));
    } else {
      html = shortHtml(uniqueid, slot, q.text);
      key[name] = q.answers[0]?.text ?? '';
    }
    return { page: i, slot, number: String(slot), type: q.type, html, maxMark: q.mark };
  });
  return {
    id, courseId: course.id, courseTitle: course.title, name: d.name, intro: d.intro ? plainToHtml(d.intro) : null,
    allowOffline: d.timeLimitMin === 0, timeLimit: d.timeLimitMin * 60, maxGrade: d.maxGrade,
    timeClose: d.timeClose, uniqueid, pages, key,
  };
}

/** The seeded quiz modules get an editor copy on first open (matches mocks/data/quizzes.ts). */
function editorCopy(moduleId: string, course: CourseDetail, module: ModuleDto): (QuizEditorDto & { quizId: string }) | null {
  const s = st();
  const have = s.quizzes.get(moduleId);
  if (have) return have;
  const quiz = findMockQuizByName(course.id, module.name);
  if (!quiz) return null;
  const copy: QuizEditorDto & { quizId: string } = {
    moduleId, quizId: quiz.id, name: quiz.name, intro: 'Trois questions sur les heuristiques de Nielsen.', timeOpen: null, timeClose: quiz.timeClose,
    timeLimitMin: Math.round(quiz.timeLimit / 60), attempts: 0, maxGrade: quiz.maxGrade, visible: module.visible, locked: false, unsupported: 0,
    questions: [
      { type: 'truefalse', text: 'La « visibilité de l’état du système » est la première heuristique de Nielsen.', mark: 1, trueIsCorrect: true, answers: [] },
      {
        type: 'multichoice', text: 'Quelle heuristique est en jeu quand une application propose « Annuler » après une suppression ?', mark: 1, single: true,
        answers: [
          { text: 'Contrôle et liberté de l’utilisateur', correct: true },
          { text: 'Esthétique et design minimaliste', correct: false },
          { text: 'Aide et documentation', correct: false },
        ],
      },
      { type: 'truefalse', text: 'Une évaluation heuristique remplace les tests avec des utilisateurs.', mark: 1, trueIsCorrect: false, answers: [] },
    ],
  };
  s.quizzes.set(moduleId, copy);
  return copy;
}

// ---------------------------------------------------------------- assignments (ADR-015)

/** The assignment row behind an 'assign' module: by module id (created here), else by name (seed). */
function assignmentOf(course: CourseDetail, module: ModuleDto): AssignmentView | undefined {
  return db.assignments.find((a) => a.moduleId === module.id) ?? db.assignments.find((a) => a.courseId === course.id && a.name === module.name);
}

function assignmentEditor(module: ModuleDto, a: AssignmentView): AssignmentEditorDto {
  return {
    moduleId: module.id, assignmentId: a.id, name: a.name, intro: htmlToPlain(a.intro ?? ''),
    allowSubmissionsFromDate: a.allowSubmissionsFromDate, dueDate: a.dueDate, cutoffDate: a.cutoffDate, gradingDueDate: null,
    maxGrade: a.maxGrade, onlineText: a.requiresText, fileSubmissions: a.requiresFile, maxFiles: a.maxFiles,
    maxFileBytes: a.maxFileBytes ?? 0, visible: module.visible, hasSubmissions: !!a.submission && a.submission.state !== 'DRAFT',
  };
}

/** Draft -> the fields the student / grading views read. */
function assignmentFields(d: AssignmentDraftDto): Partial<AssignmentView> {
  return {
    name: d.name.trim(), intro: d.intro.trim() ? plainToHtml(d.intro) : null, allowSubmissionsFromDate: d.allowSubmissionsFromDate,
    dueDate: d.dueDate, cutoffDate: d.cutoffDate, maxGrade: d.maxGrade, requiresText: d.onlineText, requiresFile: d.fileSubmissions,
    maxFiles: d.fileSubmissions ? d.maxFiles : 0, maxFileBytes: d.maxFileBytes || undefined,
  };
}

/** The due date in the calendar follows the assignment. */
function syncDueEvent(a: AssignmentView) {
  db.events = db.events.filter((e) => e.id !== `ev-${a.id}`);
  if (a.dueDate) {
    db.events.push({
      id: `ev-${a.id}`, name: a.name, eventType: 'due', timeStart: a.dueDate, timeDuration: 0, courseId: a.courseId,
      description: `<p>Date limite de remise du devoir « ${escapeHtml(a.name)} ».</p>`, editable: false, sync: 'synced',
      courseShortName: a.courseShortName ?? null, assignmentId: a.id,
    });
  }
}

function validation(details: string[]) {
  return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid request', details);
}

export const authoringRoutes: MockRoute[] = [
  route('authoring', 'get', '/authoring/status', ({ user, request }) => guard(user, request) ?? HttpResponse.json({ available: true })),

  route<{ id: string }>('authoring', 'post', '/authoring/courses/:id/sections', async ({ params, request, user }) => {
    const denied = guard(user, request, params.id);
    if (denied) return denied;
    const course = db.courses.find((c) => c.id === params.id);
    if (!course) return error(404, ApiErrorCode.NOT_FOUND, 'Course not found');
    const { name } = await jsonBody<{ name: string }>(request);
    if (!name?.trim()) return validation(['name is required']);
    const s = st();
    s.seq += 1;
    const sectionIndex = Math.max(0, ...course.sections.map((x) => x.sectionIndex)) + 1;
    course.sections.push({ id: `${course.id}-snew-${s.seq}`, serverId: 9000 + s.seq, name: name.trim(), sectionIndex, summary: null, visible: true, modules: [] });
    return ok(course.id, 9000 + s.seq, 201);
  }),

  route<{ id: string }>('authoring', 'patch', '/authoring/sections/:id', async ({ params, request, user }) => {
    const found = findSection(params.id);
    if (!found) return error(404, ApiErrorCode.NOT_FOUND, 'Section not found');
    const denied = guard(user, request, found.course.id);
    if (denied) return denied;
    const { name } = await jsonBody<{ name: string }>(request);
    if (!name?.trim()) return validation(['name is required']);
    found.section.name = name.trim();
    return ok(found.course.id, found.section.serverId ?? 0);
  }),

  route<{ id: string }>('authoring', 'delete', '/authoring/sections/:id', ({ params, request, user }) => {
    const found = findSection(params.id);
    if (!found) return error(404, ApiErrorCode.NOT_FOUND, 'Section not found');
    const denied = guard(user, request, found.course.id);
    if (denied) return denied;
    if (found.section.sectionIndex === 0) return validation(['the general section cannot be deleted']);
    found.course.sections = found.course.sections.filter((s) => s.id !== params.id);
    return ok(found.course.id, found.section.serverId ?? 0);
  }),

  route<{ id: string }>('authoring', 'post', '/authoring/courses/:id/contents', async ({ params, request, user }) => {
    const denied = guard(user, request, params.id);
    if (denied) return denied;
    const b = await jsonBody<CreateContentRequest>(request);
    const found = b.sectionId ? findSection(b.sectionId) : null;
    if (!found || found.course.id !== params.id) return error(404, ApiErrorCode.NOT_FOUND, 'Section not found');
    const visible = b.visible !== false;
    let m: ModuleDto;
    if (b.type === 'page') {
      if (!b.name?.trim() || !b.content?.trim()) return validation(['name and content are required']);
      m = newModule({ name: b.name.trim(), modType: 'page', visible });
    } else if (b.type === 'url') {
      if (!b.name?.trim() || !/^https?:\/\/\S+\.\S+$/i.test(b.url ?? '')) return validation(['url must be an http(s) address']);
      m = newModule({ name: b.name.trim(), modType: 'url', externalUrl: b.url!, visible });
    } else if (b.type === 'label') {
      if (!b.content?.trim()) return validation(['content is required']);
      m = newModule({ name: b.content.trim().slice(0, 50), modType: 'label', description: plainToHtml(b.content), visible });
    } else return validation(['type must be page, url or label']);
    found.section.modules.push(m);
    return ok(params.id, m.serverId!, 201);
  }),

  route<{ id: string }>('authoring', 'post', '/authoring/courses/:id/files', async ({ params, request, user }) => {
    const denied = guard(user, request, params.id);
    if (denied) return denied;
    const form = await request.formData();
    const found = findSection(String(form.get('sectionId') ?? ''));
    if (!found || found.course.id !== params.id) return error(404, ApiErrorCode.NOT_FOUND, 'Section not found');
    const files = form.getAll('files').filter((f): f is File => typeof f !== 'string');
    if (!files.length) return validation(['at least one file is required (multipart field "files")']);
    const name = String(form.get('name') ?? '').trim();
    let last = 0;
    for (const f of files) {
      const s = st();
      s.seq += 1;
      const m = newModule({
        name: files.length === 1 && name ? name : f.name.replace(/\.[^.]+$/, '') || f.name,
        modType: 'resource',
        files: [{ id: `f-new-${s.seq}`, filename: f.name, mimeType: f.type || null, fileSize: f.size }],
      });
      found.section.modules.push(m);
      last = m.serverId!;
    }
    return ok(params.id, last, 201);
  }),

  route<{ id: string }>('authoring', 'patch', '/authoring/modules/:id', async ({ params, request, user }) => {
    const found = findModule(params.id);
    if (!found) return error(404, ApiErrorCode.NOT_FOUND, 'Content not found');
    const denied = guard(user, request, found.course.id);
    if (denied) return denied;
    const b = await jsonBody<{ name: string; visible: boolean }>(request);
    if (b.name !== undefined) {
      if (!b.name.trim()) return validation(['name is required']);
      const quiz = found.module.modType === 'quiz' ? findMockQuizByName(found.course.id, found.module.name) : undefined;
      found.module.name = b.name.trim();
      if (quiz) upsertMockQuiz({ ...quiz, name: found.module.name });
    }
    if (typeof b.visible === 'boolean') found.module.visible = b.visible;
    return ok(found.course.id, found.module.serverId ?? 0);
  }),

  route<{ id: string }>('authoring', 'delete', '/authoring/modules/:id', ({ params, request, user }) => {
    const found = findModule(params.id);
    if (!found) return error(404, ApiErrorCode.NOT_FOUND, 'Content not found');
    const denied = guard(user, request, found.course.id);
    if (denied) return denied;
    if (found.module.modType === 'quiz') {
      const quiz = findMockQuizByName(found.course.id, found.module.name);
      if (quiz) removeMockQuiz(quiz.id);
    }
    if (found.module.modType === 'assign') {
      const a = assignmentOf(found.course, found.module);
      if (a) {
        db.assignments = db.assignments.filter((x) => x !== a);
        db.grading = db.grading.filter((g) => g.assignmentId !== a.id);
        db.events = db.events.filter((e) => e.id !== `ev-${a.id}`);
      }
    }
    found.section.modules = found.section.modules.filter((m) => m.id !== params.id);
    return ok(found.course.id, found.module.serverId ?? 0);
  }),

  route<{ id: string }>('authoring', 'post', '/authoring/courses/:id/quizzes', async ({ params, request, user }) => {
    const denied = guard(user, request, params.id);
    if (denied) return denied;
    const b = (await jsonBody<CreateQuizRequest>(request)) as CreateQuizRequest;
    const found = b.sectionId ? findSection(b.sectionId) : null;
    if (!found || found.course.id !== params.id) return error(404, ApiErrorCode.NOT_FOUND, 'Section not found');
    const problems = quizDraftProblems(b);
    if (problems.length) return validation(problems);
    const { sectionId: _s, ...draft } = b;
    const m = newModule({ name: draft.name.trim(), modType: 'quiz', visible: draft.visible });
    found.section.modules.push(m);
    const quizId = `q-new-${m.serverId}`;
    upsertMockQuiz(toMockQuiz(quizId, found.course, draft));
    st().quizzes.set(m.id, { ...draft, moduleId: m.id, quizId, locked: false, unsupported: 0 });
    return ok(params.id, m.serverId!, 201);
  }),

  route<{ id: string }>('authoring', 'get', '/authoring/quizzes/:id', ({ params, request, user }) => {
    const found = findModule(params.id);
    if (!found || found.module.modType !== 'quiz') return error(404, ApiErrorCode.NOT_FOUND, 'Quiz not found');
    const denied = guard(user, request, found.course.id);
    if (denied) return denied;
    const copy = editorCopy(params.id, found.course, found.module);
    if (!copy) return error(404, ApiErrorCode.NOT_FOUND, 'Quiz not found');
    const { quizId, ...dto } = copy;
    return HttpResponse.json({ ...dto, locked: mockQuizAttempted(quizId) });
  }),

  route<{ id: string }>('authoring', 'put', '/authoring/quizzes/:id', async ({ params, request, user }) => {
    const found = findModule(params.id);
    if (!found || found.module.modType !== 'quiz') return error(404, ApiErrorCode.NOT_FOUND, 'Quiz not found');
    const denied = guard(user, request, found.course.id);
    if (denied) return denied;
    const copy = editorCopy(params.id, found.course, found.module);
    if (!copy) return error(404, ApiErrorCode.NOT_FOUND, 'Quiz not found');
    const draft = (await jsonBody<QuizDraftDto>(request)) as QuizDraftDto;
    const locked = mockQuizAttempted(copy.quizId);
    const problems = locked ? quizIssues(draft).filter((p) => p !== 'questions') : quizDraftProblems(draft);
    if (problems.length) return validation(problems);
    const next = { ...copy, ...draft, questions: locked ? copy.questions : draft.questions };
    st().quizzes.set(params.id, next);
    found.module.name = next.name.trim();
    found.module.visible = next.visible;
    upsertMockQuiz(toMockQuiz(copy.quizId, found.course, next));
    return ok(found.course.id, found.module.serverId ?? 0);
  }),

  route<{ id: string }>('authoring', 'post', '/authoring/courses/:id/assignments', async ({ params, request, user }) => {
    const denied = guard(user, request, params.id);
    if (denied) return denied;
    const b = (await jsonBody<CreateAssignmentRequest>(request)) as CreateAssignmentRequest;
    const found = b.sectionId ? findSection(b.sectionId) : null;
    if (!found || found.course.id !== params.id) return error(404, ApiErrorCode.NOT_FOUND, 'Section not found');
    const problems = assignmentIssues(b);
    if (problems.length) return validation(problems);
    const m = newModule({ name: b.name.trim(), modType: 'assign', visible: b.visible });
    found.section.modules.push(m);
    const a: AssignmentView = {
      id: `a-new-${m.serverId}`, serverId: m.serverId, moduleId: m.id, courseId: found.course.id, courseTitle: found.course.title,
      courseShortName: found.course.shortName ?? undefined, intro: null, allowSubmissionsFromDate: null, dueDate: null, cutoffDate: null,
      requiresText: true, requiresFile: false, maxFiles: 0, maxGrade: 20, submission: null, attachments: [], name: b.name,
      ...assignmentFields(b),
    };
    db.assignments.push(a);
    syncDueEvent(a);
    return ok(params.id, m.serverId!, 201);
  }),

  route<{ id: string }>('authoring', 'get', '/authoring/assignments/:id', ({ params, request, user }) => {
    const found = findModule(params.id);
    if (!found || found.module.modType !== 'assign') return error(404, ApiErrorCode.NOT_FOUND, 'Assignment not found');
    const denied = guard(user, request, found.course.id);
    if (denied) return denied;
    const a = assignmentOf(found.course, found.module);
    if (!a) return error(404, ApiErrorCode.NOT_FOUND, 'Assignment not found');
    return HttpResponse.json(assignmentEditor(found.module, a));
  }),

  route<{ id: string }>('authoring', 'put', '/authoring/assignments/:id', async ({ params, request, user }) => {
    const found = findModule(params.id);
    if (!found || found.module.modType !== 'assign') return error(404, ApiErrorCode.NOT_FOUND, 'Assignment not found');
    const denied = guard(user, request, found.course.id);
    if (denied) return denied;
    const a = assignmentOf(found.course, found.module);
    if (!a) return error(404, ApiErrorCode.NOT_FOUND, 'Assignment not found');
    const d = (await jsonBody<AssignmentDraftDto>(request)) as AssignmentDraftDto;
    const problems = assignmentIssues(d);
    if (problems.length) return validation(problems);
    Object.assign(a, assignmentFields(d), { moduleId: found.module.id });
    found.module.name = a.name;
    found.module.visible = d.visible;
    syncDueEvent(a);
    return ok(found.course.id, found.module.serverId ?? 0);
  }),
];
