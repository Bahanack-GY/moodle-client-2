/**
 * Mock API registry.
 *
 * Every mocked endpoint is a MockRoute tagged with a group and a key
 * ("GET /courses/:id"). Which ones are active is decided by VITE_MOCK_API
 * (comma-separated tokens, evaluated left to right):
 *   all            every mocked endpoint (default in `vite dev`)
 *   none           nothing (the app talks to the real backend only)
 *   courses        a whole group: health, auth, profiles, sync, courses,
 *                  files, assignments, grades, calendar, chat, registration
 *   GET /courses   a single endpoint
 *   -auth          remove a group (or "-GET /courses/:id" a single endpoint)
 * Example — real auth + courses on central, everything else mocked:
 *   VITE_MOCK_API=all,-health,-auth,-courses
 * Requests no active mock answers pass through to the network (MSW "bypass").
 */
import { authRoutes } from './handlers/auth.ts';
import { syncRoutes } from './handlers/sync.ts';
import { courseRoutes } from './handlers/courses.ts';
import { assignmentRoutes } from './handlers/assignments.ts';
import { calendarRoutes, chatRoutes, gradeRoutes, resetChatState } from './handlers/other.ts';
import { quizzesRoutes } from './handlers/quizzes.ts';
import { adminRoutes } from './handlers/admin.ts';
import { realtimeRoutes } from './handlers/realtime.ts';
import { authoringRoutes } from './handlers/authoring.ts';
import { registrationRoutes } from './handlers/registration.ts';
import { resetDb } from './db.ts';
import { resetAdminState } from './data/admin.ts';
import { resetRegistrationState } from './data/registration.ts';
import type { MockRoute } from './http.ts';

export const allRoutes: MockRoute[] = [
  ...authRoutes,
  ...syncRoutes,
  ...courseRoutes,
  ...assignmentRoutes,
  ...gradeRoutes,
  ...calendarRoutes,
  ...chatRoutes,
  ...quizzesRoutes,
  ...adminRoutes,
  ...realtimeRoutes,
  ...authoringRoutes,
  ...registrationRoutes,
];

export function selectRoutes(spec: string | undefined, routes: MockRoute[] = allRoutes): MockRoute[] {
  const tokens = (spec ?? 'all')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  let active = new Set<MockRoute>();
  for (const tok of tokens) {
    const remove = tok.startsWith('-');
    const name = remove ? tok.slice(1).trim() : tok;
    const matched =
      name === 'all' ? routes : name === 'none' ? [] : routes.filter((r) => r.group === name || r.key === name);
    if (name === 'none') active = new Set();
    for (const r of matched) {
      if (remove) active.delete(r);
      else active.add(r);
    }
  }
  return routes.filter((r) => active.has(r));
}

export function resetMocks() {
  resetDb();
  resetChatState();
  resetAdminState();
  resetRegistrationState();
}
