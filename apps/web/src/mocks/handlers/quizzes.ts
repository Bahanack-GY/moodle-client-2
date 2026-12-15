/**
 * Offline quizzes (ADR-006):
 *   GET  /quizzes?courseId=   GET /quizzes/:id
 *   POST /quizzes/:id/attempts      start or resume (needs central; desktop offline -> CENTRAL_UNREACHABLE)
 *   PUT  /quiz-attempts/:id         save answers / finish
 * Desktop (local tier): writes are queued (sync 'pending'; finish => finishRequested).
 * Web (central): writes go through; finishing grades the attempt immediately.
 */
import { ApiErrorCode, type QuizAttemptDto, type QuizDto, type SaveQuizAnswersRequest } from '@mc/types';
import { db, scenario, type MockDb } from '../db.ts';
import { error, HttpResponse, isLocalTier, jsonBody, route, type MockRoute } from '../http.ts';
import type { MockUser } from '../data/seed.ts';
import { seedAttempts, seedQuizzes, type MockQuiz } from '../data/quizzes.ts';
import { courseIdsFor } from './courses.ts';

interface QuizState {
  quizzes: MockQuiz[];
  /** key `${userId}:${quizId}` */
  attempts: Map<string, QuizAttemptDto>;
  seq: number;
}

// Keyed by the db object, so resetMocks() (which rebuilds db) also resets quizzes.
const states = new WeakMap<MockDb, QuizState>();
function state(): QuizState {
  let s = states.get(db);
  if (!s) {
    const quizzes = seedQuizzes();
    s = { quizzes, attempts: new Map(), seq: 0 };
    for (const a of seedAttempts(quizzes)) {
      for (const u of db.users) s.attempts.set(`${u.id}:${a.quizId}`, structuredClone(a));
    }
    states.set(db, s);
  }
  return s;
}

function toDto(q: MockQuiz, user: MockUser): QuizDto {
  const { uniqueid: _u, pages: _p, key: _k, ...rest } = q;
  return { ...rest, attempt: state().attempts.get(`${user.id}:${q.id}`) ?? null };
}

function findQuiz(id: string, user: MockUser): MockQuiz | null {
  const q = state().quizzes.find((x) => x.id === id);
  return q && courseIdsFor(user).has(q.courseId) ? q : null;
}

function grade(q: MockQuiz, answers: { name: string; value: string }[]): number {
  const keys = Object.entries(q.key);
  const right = keys.filter(([name, value]) => answers.some((a) => a.name === name && a.value === value)).length;
  return Math.round((right / keys.length) * q.maxGrade * 100) / 100;
}

/** Teacher authoring (mock): a quiz published from the editor, or its new settings. */
export function upsertMockQuiz(q: MockQuiz) {
  const s = state();
  const i = s.quizzes.findIndex((x) => x.id === q.id);
  if (i >= 0) s.quizzes[i] = q;
  else s.quizzes.push(q);
}
export function findMockQuizByName(courseId: string, name: string): MockQuiz | undefined {
  return state().quizzes.find((q) => q.courseId === courseId && q.name === name);
}
/** Quiz grade items of a course (teacher gradebook mock). */
export function mockQuizzesOfCourse(courseId: string): { id: string; name: string; maxGrade: number }[] {
  return state().quizzes.filter((q) => q.courseId === courseId).map((q) => ({ id: q.id, name: q.name, maxGrade: q.maxGrade }));
}
export function removeMockQuiz(id: string) {
  const s = state();
  s.quizzes = s.quizzes.filter((q) => q.id !== id);
}
/** Has anyone started this quiz? (its questions are then locked) */
export function mockQuizAttempted(id: string): boolean {
  return [...state().attempts.values()].some((a) => a.quizId === id);
}

/** Queued quiz writes (desktop outbox), for the sync status. */
export function quizPendingCount(): number {
  return [...state().attempts.values()].filter((a) => a.sync === 'pending').length;
}

/** What a successful sync does: push answers; requested finishes get graded. */
export function flushQuizzes() {
  const s = state();
  for (const [k, a] of s.attempts) {
    if (a.sync !== 'pending') continue;
    a.sync = 'synced';
    if (a.finishRequested) {
      const q = s.quizzes.find((x) => x.id === a.quizId);
      a.state = 'finished';
      a.finishRequested = false;
      if (q) a.grade = grade(q, a.answers);
    }
    s.attempts.set(k, a);
  }
}

export const quizzesRoutes: MockRoute[] = [
  route('quizzes', 'get', '/quizzes', ({ request, user }) => {
    const courseId = new URL(request.url).searchParams.get('courseId');
    const ids = courseIdsFor(user);
    return HttpResponse.json(
      state()
        .quizzes.filter((q) => ids.has(q.courseId) && (!courseId || q.courseId === courseId))
        .map((q) => toDto(q, user)),
    );
  }),

  route<{ id: string }>('quizzes', 'get', '/quizzes/:id', ({ params, user }) => {
    const q = findQuiz(params.id, user);
    return q ? HttpResponse.json(toDto(q, user)) : error(404, ApiErrorCode.NOT_FOUND, 'Quiz not found');
  }),

  route<{ id: string }>('quizzes', 'post', '/quizzes/:id/attempts', ({ params, request, user }) => {
    const q = findQuiz(params.id, user);
    if (!q) return error(404, ApiErrorCode.NOT_FOUND, 'Quiz not found');
    if (isLocalTier(request) && scenario.syncPhase === 'offline') {
      return error(503, ApiErrorCode.CENTRAL_UNREACHABLE, 'Central server unreachable');
    }
    const s = state();
    const key = `${user.id}:${q.id}`;
    const existing = s.attempts.get(key);
    if (existing && existing.state !== 'finished') return HttpResponse.json(existing);
    s.seq += 1;
    const attempt: QuizAttemptDto = {
      id: `qa-${q.id}-${s.seq}`, quizId: q.id, state: 'inprogress', pages: q.pages, answers: [],
      finishRequested: false, grade: null, sync: 'synced',
    };
    s.attempts.set(key, attempt);
    return HttpResponse.json(attempt, { status: 201 });
  }),

  route<{ id: string }>('quizzes', 'put', '/quiz-attempts/:id', async ({ params, request, user }) => {
    const s = state();
    const entry = [...s.attempts.entries()].find(([k, a]) => k.startsWith(`${user.id}:`) && a.id === params.id);
    if (!entry) return error(404, ApiErrorCode.NOT_FOUND, 'Attempt not found');
    const [, attempt] = entry;
    const q = s.quizzes.find((x) => x.id === attempt.quizId)!;
    if (attempt.state === 'finished') return error(409, ApiErrorCode.CONFLICT, 'Attempt already finished');
    const body = await jsonBody<SaveQuizAnswersRequest>(request);
    if (!Array.isArray(body.answers)) return error(400, ApiErrorCode.VALIDATION_FAILED, 'answers is required', ['answers']);
    attempt.answers = body.answers.filter((a) => typeof a?.name === 'string' && typeof a?.value === 'string');
    const local = isLocalTier(request);
    if (body.finish) {
      attempt.finishRequested = true;
      if (local) {
        attempt.sync = 'pending';
      } else {
        attempt.state = 'finished';
        attempt.grade = grade(q, attempt.answers);
        attempt.sync = 'synced';
      }
    } else {
      attempt.sync = local ? 'pending' : 'synced';
    }
    return HttpResponse.json(attempt);
  }),
];
