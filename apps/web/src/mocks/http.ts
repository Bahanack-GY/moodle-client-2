import { delay, http, HttpResponse, type HttpResponseResolver, type PathParams } from 'msw';
import { ApiErrorCode, type ApiErrorBody } from '@mc/types';
import { db, scenario } from './db.ts';
import type { MockUser } from './data/seed.ts';

export type MockGroup =
  | 'health'
  | 'auth'
  | 'profiles'
  | 'sync'
  | 'courses'
  | 'files'
  | 'assignments'
  | 'grades'
  | 'calendar'
  | 'chat'
  | 'quizzes'
  | 'admin'
  | 'config'
  | 'realtime'
  | 'authoring'
  | 'registration';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface MockRoute {
  group: MockGroup;
  /** e.g. "GET /courses/:id" — usable in VITE_MOCK_API to toggle one endpoint. */
  key: string;
  handler: ReturnType<typeof http.get>;
}

/** Groups that `?mock-fail=CODE` affects (data screens, not auth). */
const DATA_GROUPS = new Set<MockGroup>(['courses', 'assignments', 'grades', 'calendar', 'files', 'chat', 'quizzes']);

export function error(status: number, code: ApiErrorCode | string, message: string, details?: string[]) {
  const body: ApiErrorBody = { statusCode: status, code, message, ...(details ? { details } : {}) };
  return HttpResponse.json(body, { status });
}

export const TOKEN_PREFIX = 'mock.';

export function userFrom(request: Request): MockUser | null {
  const h = request.headers.get('authorization') ?? '';
  const m = /^Bearer\s+mock\.(.+)$/.exec(h);
  if (!m) return null;
  return db.users.find((u) => u.id === m[1]) ?? null;
}

interface Ctx<P extends PathParams> {
  request: Request;
  params: P;
  user: MockUser;
}

/**
 * Declare one mocked endpoint. `auth: true` (default) answers 401
 * UNAUTHENTICATED without a valid mock token, like the real guards.
 */
export function route<P extends PathParams = PathParams>(
  group: MockGroup,
  method: Method,
  path: string,
  resolve: (ctx: Ctx<P>) => Response | Promise<Response>,
  opts: { auth?: boolean } = {},
): MockRoute {
  const needsAuth = opts.auth ?? true;
  const resolver: HttpResponseResolver<P> = async ({ request, params }) => {
    if (scenario.latency) await delay(scenario.latency);
    else if (import.meta.env.MODE !== 'test') await delay(120);
    const user = userFrom(request);
    if (needsAuth && !user) return error(401, ApiErrorCode.UNAUTHENTICATED, 'Missing or invalid token');
    if (scenario.failWith && DATA_GROUPS.has(group)) {
      return error(scenario.failWith === ApiErrorCode.MOODLE_UNREACHABLE ? 503 : 500, scenario.failWith, 'Mock failure');
    }
    return resolve({ request, params: params as P, user: user! });
  };
  // `*/api/v1/...` matches both the central and the local backend base URLs.
  const handler = http[method](`*/api/v1${path}`, resolver as HttpResponseResolver) as ReturnType<typeof http.get>;
  return { group, key: `${method.toUpperCase()} ${path}`, handler };
}

/** Requests to the local backend (127.0.0.1) model the desktop tier. */
export function isLocalTier(request: Request): boolean {
  try {
    return new URL(request.url).hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export async function jsonBody<T>(request: Request): Promise<Partial<T>> {
  try {
    return (await request.json()) as Partial<T>;
  } catch {
    return {};
  }
}

export { HttpResponse };
