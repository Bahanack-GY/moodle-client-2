/**
 * Prefetch on intent (hover / focus): load the route's code chunk and warm its
 * main query, so list → detail navigation renders without a skeleton.
 * Dynamic imports here hit the same chunks as the router's `lazy` routes.
 */
import type { QueryClient } from '@tanstack/react-query';
import { endpoints } from '../api/endpoints.ts';
import { qk } from '../api/queries.ts';

let client: QueryClient | null = null;
export function setPrefetchClient(qc: QueryClient) {
  client = qc;
}

const done = new Set<string>();
function once(key: string, fn: () => unknown) {
  if (done.has(key)) return;
  done.add(key);
  try {
    const r = fn();
    if (r instanceof Promise) r.catch(() => done.delete(key));
  } catch {
    done.delete(key);
  }
}

const MODULES: [RegExp, () => Promise<unknown>][] = [
  [/^\/courses\/[^/]+$/, () => import('../features/courses/CourseDetailPage.tsx')],
  [/^\/courses$/, () => import('../features/courses/CourseListPage.tsx')],
  [/^\/assignments\/[^/]+$/, () => import('../features/assignments/AssignmentDetailPage.tsx')],
  [/^\/assignments$/, () => import('../features/assignments/AssignmentsPage.tsx')],
  [/^\/quizzes\/[^/]+$/, () => import('../features/quizzes/QuizPage.tsx')],
  [/^\/quizzes$/, () => import('../features/quizzes/QuizListPage.tsx')],
  [/^\/grades/, () => import('../features/grades/GradesPage.tsx')],
  [/^\/calendar/, () => import('../features/calendar/CalendarPage.tsx')],
  [/^\/media/, () => import('../features/media/MediaPage.tsx')],
  [/^\/messages/, () => import('../features/messages/MessagesPage.tsx')],
  [/^\/settings/, () => import('../features/settings/SettingsPage.tsx')],
  [/^\/profile/, () => import('../features/profile/ProfilePage.tsx')],
  [/^\/admin/, () => import('../features/admin/AdminPage.tsx')],
  [/^\/demandes/, () => import('../features/registration/DemandesPage.tsx')],
];

/** Warm code + data for a path the user is about to open. Never throws. */
export function prefetchPath(path: string) {
  const p = path.split(/[?#]/)[0] ?? path;
  const mod = MODULES.find(([re]) => re.test(p));
  if (mod) once(`mod:${mod[0].source}`, mod[1]);
  if (!client) return;
  const qc = client;
  let m: RegExpExecArray | null;
  const stale = { staleTime: 30_000 };
  if ((m = /^\/courses\/([^/]+)$/.exec(p))) {
    const id = decodeURIComponent(m[1]!);
    void qc.prefetchQuery({ queryKey: qk.course(id), queryFn: () => endpoints.course(id), ...stale });
  } else if ((m = /^\/assignments\/([^/]+)$/.exec(p))) {
    const id = decodeURIComponent(m[1]!);
    void qc.prefetchQuery({ queryKey: qk.assignment(id), queryFn: () => endpoints.assignment(id), ...stale });
  } else if ((m = /^\/quizzes\/([^/]+)$/.exec(p))) {
    const id = decodeURIComponent(m[1]!);
    void qc.prefetchQuery({ queryKey: qk.quiz(id), queryFn: () => endpoints.quiz(id), ...stale });
  } else if (p === '/courses') {
    void qc.prefetchQuery({ queryKey: qk.courses, queryFn: endpoints.courses, ...stale });
  }
}
