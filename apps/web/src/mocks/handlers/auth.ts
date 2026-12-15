import { ApiErrorCode, type AuthUser, type CreateProfileRequest, type LoginResponse } from '@mc/types';
import { db, scenario } from '../db.ts';
import { error, HttpResponse, isLocalTier, jsonBody, route, type MockRoute } from '../http.ts';
import type { MockUser } from '../data/seed.ts';
import { applicationLoginStatus } from './registration.ts';

/**
 * Mock credentials: the seeded usernames (etu.mbarga, etu.fotso, prof.ngono)
 * with any non-empty password except "wrong". Trigger usernames for the
 * error states: "moodle.down" (MOODLE_UNREACHABLE), "suspendu" (MOODLE_ERROR
 * suspended), "bloque" (HTTP 429), "nouveau.mdp" (forcepasswordchange).
 */
function publicUser(u: MockUser): AuthUser {
  const { email: _e, idNumber: _i, ...rest } = u;
  return { ...rest, moodleTokenExpired: rest.moodleTokenExpired || scenario.syncPhase === 'reauth' };
}

function checkCredentials(username: string | undefined, password: string | undefined): MockUser | Response {
  if (!username || !password) {
    return error(400, ApiErrorCode.VALIDATION_FAILED, 'username and password are required', ['username', 'password']);
  }
  const u = username.trim().toLowerCase();
  if (u === 'moodle.down') return error(503, ApiErrorCode.MOODLE_UNREACHABLE, 'Moodle unreachable');
  if (u === 'suspendu') return error(502, ApiErrorCode.MOODLE_ERROR, 'Moodle error', ['suspended']);
  if (u === 'nouveau.mdp') return error(502, ApiErrorCode.MOODLE_ERROR, 'Moodle error', ['forcepasswordchange']);
  if (u === 'bloque') return error(429, ApiErrorCode.RATE_LIMITED, 'Too many requests');
  const user = db.users.find((x) => x.username === u);
  // ADR-013: a teacher applicant without a Moodle account yet (pending / refused).
  if (!user && password !== 'wrong') {
    const status = applicationLoginStatus(u);
    if (status) return status;
  }
  if (!user || password === 'wrong') return error(401, ApiErrorCode.INVALID_CREDENTIALS, 'Invalid credentials');
  return user;
}

export function loginResponse(user: MockUser): LoginResponse {
  return { accessToken: `mock.${user.id}`, expiresIn: 3600, user: publicUser(user) };
}

export const authRoutes: MockRoute[] = [
  route('health', 'get', '/health', ({ request }) =>
    HttpResponse.json({ status: 'ok', tier: isLocalTier(request) ? 'local' : 'central', time: new Date().toISOString() }),
  { auth: false }),

  route('auth', 'post', '/auth/login', async ({ request }) => {
    const body = await jsonBody<{ username: string; password: string; profileId: string }>(request);
    if (body.profileId) {
      // Desktop offline login against a local profile.
      const profile = db.profiles.find((p) => p.id === body.profileId);
      if (!profile) return error(401, ApiErrorCode.INVALID_CREDENTIALS, 'Unknown profile');
      if (!body.password) return error(400, ApiErrorCode.VALIDATION_FAILED, 'password is required', ['password']);
      if (body.password === 'wrong') return error(401, ApiErrorCode.INVALID_CREDENTIALS, 'Invalid credentials');
      const user = db.users.find((u) => u.username === profile.username)!;
      profile.lastLoginAt = new Date().toISOString();
      return HttpResponse.json(loginResponse(user));
    }
    const res = checkCredentials(body.username, body.password);
    if (res instanceof Response) return res;
    return HttpResponse.json(loginResponse(res));
  }, { auth: false }),

  route('auth', 'get', '/auth/me', ({ user }) => HttpResponse.json(publicUser(user))),

  route('auth', 'post', '/auth/moodle/reconnect', async ({ request, user }) => {
    const body = await jsonBody<{ password: string }>(request);
    if (!body.password) return error(400, ApiErrorCode.VALIDATION_FAILED, 'password is required', ['password']);
    if (body.password === 'wrong') return error(401, ApiErrorCode.INVALID_CREDENTIALS, 'Invalid credentials');
    user.moodleTokenExpired = false;
    if (scenario.syncPhase === 'reauth') scenario.syncPhase = undefined;
    return HttpResponse.json(publicUser(user));
  }),

  // --- local profiles (desktop) ---
  route('profiles', 'get', '/profiles', () => HttpResponse.json(scenario.empty ? [] : db.profiles), { auth: false }),

  route('profiles', 'post', '/profiles', async ({ request }) => {
    const body = await jsonBody<CreateProfileRequest>(request);
    const res = checkCredentials(body.username, body.password);
    if (res instanceof Response) return res;
    let profile = db.profiles.find((p) => p.username === res.username);
    if (!profile) {
      profile = { id: `p-${res.id.slice(2)}`, username: res.username, name: res.name, role: res.role, lastLoginAt: null, pendingCount: 0 };
      db.profiles.push(profile);
    }
    return HttpResponse.json(profile, { status: 201 });
  }, { auth: false }),

  route<{ id: string }>('profiles', 'delete', '/profiles/:id', ({ params, user }) => {
    const profile = db.profiles.find((p) => p.id === params.id);
    if (!profile) return error(404, 'NOT_FOUND', 'Profile not found');
    if (profile.username !== user.username) return error(403, ApiErrorCode.FORBIDDEN, 'Own profile only');
    db.profiles = db.profiles.filter((p) => p.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
];
