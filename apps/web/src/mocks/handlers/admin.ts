/**
 * Administration (S8) + public config mocks. ADMIN reads, SUPERADMIN acts.
 * State lives in mocks/data/admin.ts (resetAdminState()).
 */
import {
  ApiErrorCode,
  UserRole,
  type AdminCourseDto,
  type AdminOverviewDto,
  type CourseMemberDto,
  type CreateCourseRequest,
  type CreateCourseResponse,
  type EnrolMembersRequest,
  type MoodlePersonDto,
  type AdminUserDto,
  type CreateMoodleUserRequest,
  type CreateMoodleUserResponse,
  type PublicConfigDto,
  type SetRoleRequest,
  type SetServerTokenRequest,
  type UpdateServerConfigRequest,
} from '@mc/types';
import { adminState, auditLog } from '../data/admin.ts';
import { error, HttpResponse, jsonBody, route, type MockRoute } from '../http.ts';
import type { MockUser } from '../data/seed.ts';
import { pendingApplicationsFor } from './registration.ts';

/** Effective role: the admin table wins (role changes apply to the session). */
function effectiveRole(user: MockUser): UserRole {
  return adminState.users.find((u) => u.username === user.username)?.role ?? user.role;
}
const isAdmin = (r: UserRole) => r === UserRole.ADMIN || r === UserRole.SUPERADMIN;

function guard(user: MockUser, write: boolean): Response | null {
  const r = effectiveRole(user);
  if (!isAdmin(r) || (write && r !== UserRole.SUPERADMIN)) {
    return error(403, ApiErrorCode.FORBIDDEN, 'Insufficient role for this action');
  }
  return null;
}

const ROLES = Object.values(UserRole) as string[];
const USERNAME = /^[a-z0-9._-]{2,100}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STRONG = (p: string) => p.length >= 8 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);

function memberOf(moodleUserId: number, role: CourseMemberDto['role']): CourseMemberDto | null {
  const u = adminState.users.find((x) => x.moodleUserId === moodleUserId);
  return u ? { moodleUserId, name: u.name, email: `${u.username}@enspy.cm`, role } : null;
}
const sortMembers = (list: CourseMemberDto[]) =>
  [...list].sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, 'fr') : a.role === 'TEACHER' ? -1 : 1));
function withMembers(c: AdminCourseDto): AdminCourseDto {
  const list = adminState.members[c.moodleId] ?? [];
  return { ...c, teachers: sortMembers(list).filter((m) => m.role === 'TEACHER').map((m) => m.name), studentCount: list.filter((m) => m.role === 'STUDENT').length };
}

export const adminRoutes: MockRoute[] = [
  route(
    'config',
    'get',
    '/config/public',
    () => {
      const body: PublicConfigDto = {
        announcement: adminState.config.announcement,
        autoSyncIntervalSec: adminState.config.autoSyncIntervalSec,
        registration: {
          students: adminState.config.serverTokenSet && adminState.config.studentSignupOpen !== false,
          teachers: adminState.config.serverTokenSet && adminState.config.teacherApplicationsOpen !== false,
        },
      };
      return HttpResponse.json(body);
    },
    { auth: false },
  ),

  route('admin', 'get', '/admin/overview', ({ user }) => {
    const denied = guard(user, false);
    if (denied) return denied;
    const usersByRole = Object.fromEntries(ROLES.map((r) => [r, 0])) as Record<UserRole, number>;
    for (const u of adminState.users) usersByRole[u.role] += 1;
    const body: AdminOverviewDto = {
      usersByRole,
      devices: adminState.devices.length,
      syncsLast24h: adminState.syncsLast24h,
      serverTokenSet: adminState.config.serverTokenSet,
      pendingTeacherApplications: pendingApplicationsFor(user),
    };
    return HttpResponse.json(body);
  }),

  route('admin', 'get', '/admin/users', ({ user }) => guard(user, false) ?? HttpResponse.json(adminState.users)),

  route<{ id: string }>('admin', 'patch', '/admin/users/:id/role', async ({ user, params, request }) => {
    const denied = guard(user, true);
    if (denied) return denied;
    const target = adminState.users.find((u) => u.id === params.id);
    if (!target) return error(404, ApiErrorCode.NOT_FOUND, 'User not found');
    const body = await jsonBody<SetRoleRequest>(request);
    if (body.role !== null && (body.role === undefined || !ROLES.includes(body.role))) {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'role must be a UserRole or null', ['role']);
    }
    const next = body.role ?? target.detectedRole;
    const superadmins = adminState.users.filter((u) => u.role === UserRole.SUPERADMIN).length;
    if (target.role === UserRole.SUPERADMIN && next !== UserRole.SUPERADMIN && superadmins <= 1) {
      return error(409, ApiErrorCode.CONFLICT, 'Il doit toujours rester au moins un Superadmin');
    }
    target.role = next;
    target.roleOverridden = body.role !== null && body.role !== target.detectedRole;
    auditLog(user.username, 'user.role', target.username);
    return HttpResponse.json(target);
  }),

  route('admin', 'post', '/admin/moodle-users', async ({ user, request }) => {
    const denied = guard(user, true);
    if (denied) return denied;
    if (!adminState.config.serverTokenSet) {
      return error(409, ApiErrorCode.CONFLICT, 'Le token du serveur Moodle n’est pas configuré');
    }
    const b = await jsonBody<CreateMoodleUserRequest>(request);
    const problems: string[] = [];
    if (!b.username || !USERNAME.test(b.username)) problems.push('username');
    if (!b.password || !STRONG(b.password)) problems.push('password');
    if (!b.firstname?.trim()) problems.push('firstname');
    if (!b.lastname?.trim()) problems.push('lastname');
    if (!b.email || !EMAIL.test(b.email)) problems.push('email');
    if (!b.role || !ROLES.includes(b.role)) problems.push('role');
    if (problems.length) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid account', problems);
    if (adminState.users.some((u) => u.username === b.username)) {
      return error(409, ApiErrorCode.CONFLICT, 'Ce nom d’utilisateur existe déjà dans Moodle');
    }
    const created: AdminUserDto = {
      id: `u-new-${Date.now()}`,
      moodleUserId: 200 + adminState.users.length,
      username: b.username!,
      name: `${b.firstname!.trim()} ${b.lastname!.trim()}`,
      role: b.role!,
      detectedRole: b.role === UserRole.TEACHER ? UserRole.TEACHER : UserRole.STUDENT,
      roleOverridden: b.role !== UserRole.TEACHER && b.role !== UserRole.STUDENT,
      lastLoginAt: null,
      moodleTokenExpired: false,
      devices: 0,
    };
    adminState.users.push(created);
    auditLog(user.username, 'user.create', created.username);
    const failed = (b.enrolInMoodleCourseIds ?? [])
      .map((cid) => adminState.courses.find((c) => c.moodleId === cid))
      .filter((c) => !c || !c.visible);
    const body: CreateMoodleUserResponse = {
      user: created,
      warning: failed.length
        ? `Inscription impossible au cours ${failed.map((c) => c?.shortname ?? '?').join(', ')} (cours masqué).`
        : null,
    };
    return HttpResponse.json(body, { status: 201 });
  }),

  route('admin', 'get', '/admin/courses', ({ user }) => {
    const denied = guard(user, false);
    if (denied) return denied;
    if (!adminState.config.serverTokenSet) {
      return error(409, ApiErrorCode.CONFLICT, 'Le token du serveur Moodle n’est pas configuré');
    }
    return HttpResponse.json(adminState.courses.map(withMembers));
  }),

  route('admin', 'get', '/admin/course-categories', ({ user }) => guard(user, false) ?? HttpResponse.json(adminState.categories)),

  // ADR-012 (amended): a teacher creates their own course and is its teacher.
  route('admin', 'get', '/teaching/course-categories', ({ user }) =>
    [UserRole.TEACHER, UserRole.SUPERADMIN].includes(effectiveRole(user))
      ? HttpResponse.json(adminState.categories)
      : error(403, ApiErrorCode.FORBIDDEN, 'Insufficient role for this action'),
  ),
  route('admin', 'post', '/teaching/courses', async ({ user, request }) => {
    if (![UserRole.TEACHER, UserRole.SUPERADMIN].includes(effectiveRole(user))) {
      return error(403, ApiErrorCode.FORBIDDEN, 'Insufficient role for this action');
    }
    const b = await jsonBody<CreateCourseRequest>(request);
    if (!b.fullname?.trim() || !b.shortname?.trim() || !adminState.categories.some((c) => c.id === b.categoryId)) {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid course');
    }
    const shortname = b.shortname.trim();
    if (adminState.courses.some((c) => c.shortname.toLowerCase() === shortname.toLowerCase())) {
      return error(409, ApiErrorCode.CONFLICT, `Le nom abrégé « ${shortname} » est déjà utilisé par un autre cours`);
    }
    const course: AdminCourseDto = {
      moodleId: Math.max(...adminState.courses.map((c) => c.moodleId)) + 1,
      fullname: b.fullname.trim(),
      shortname,
      categoryId: b.categoryId!,
      visible: true,
      startDate: b.startDate ? new Date(b.startDate).toISOString() : new Date().toISOString(),
    };
    adminState.courses.push(course);
    const me = adminState.users.find((u) => u.username === user.username);
    adminState.members[course.moodleId] = me ? [memberOf(me.moodleUserId, 'TEACHER')!] : [];
    auditLog(user.username, 'teacher.course.create', course.shortname);
    const body: CreateCourseResponse = { course: withMembers(course), warning: null };
    return HttpResponse.json(body, { status: 201 });
  }),

  route('admin', 'get', '/admin/moodle-users', ({ user, request }) => {
    const denied = guard(user, false);
    if (denied) return denied;
    const q = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase();
    if (q.length < 2) return HttpResponse.json([]);
    const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const body: MoodlePersonDto[] = adminState.users
      .filter((u) => fold(u.name).includes(fold(q)) || u.username.includes(q))
      .slice(0, 30)
      .map((u) => ({ moodleUserId: u.moodleUserId, name: u.name, username: u.username, email: `${u.username}@enspy.cm` }));
    return HttpResponse.json(body);
  }),

  route('admin', 'post', '/admin/courses', async ({ user, request }) => {
    const denied = guard(user, true);
    if (denied) return denied;
    const b = await jsonBody<CreateCourseRequest>(request);
    const problems: string[] = [];
    if (!b.fullname?.trim()) problems.push('fullname');
    if (!b.shortname?.trim()) problems.push('shortname');
    if (!adminState.categories.some((c) => c.id === b.categoryId)) problems.push('categoryId');
    if (problems.length) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid course', problems);
    const fullname = b.fullname!.trim();
    const shortname = b.shortname!.trim();
    if (adminState.courses.some((c) => c.shortname.toLowerCase() === shortname.toLowerCase())) {
      return error(409, ApiErrorCode.CONFLICT, `Le nom abrégé « ${shortname} » est déjà utilisé par un autre cours`);
    }
    const course: AdminCourseDto = {
      moodleId: Math.max(...adminState.courses.map((c) => c.moodleId)) + 1,
      fullname,
      shortname,
      categoryId: b.categoryId!,
      visible: true,
      startDate: b.startDate ? new Date(b.startDate).toISOString() : new Date().toISOString(),
    };
    adminState.courses.push(course);
    adminState.members[course.moodleId] = (b.teacherMoodleUserIds ?? []).map((id) => memberOf(id, 'TEACHER')).filter((m): m is CourseMemberDto => !!m);
    auditLog(user.username, 'admin.course.create', course.shortname);
    const body: CreateCourseResponse = { course: withMembers(course), warning: null };
    return HttpResponse.json(body, { status: 201 });
  }),

  route<{ id: string }>('admin', 'get', '/admin/courses/:id/members', ({ user, params }) => {
    const denied = guard(user, false);
    if (denied) return denied;
    const list = adminState.members[Number(params.id)];
    return list ? HttpResponse.json(sortMembers(list)) : error(404, ApiErrorCode.NOT_FOUND, 'Course not found');
  }),

  route<{ id: string }>('admin', 'post', '/admin/courses/:id/members', async ({ user, params, request }) => {
    const denied = guard(user, true);
    if (denied) return denied;
    const list = adminState.members[Number(params.id)];
    if (!list) return error(404, ApiErrorCode.NOT_FOUND, 'Course not found');
    const b = await jsonBody<EnrolMembersRequest>(request);
    if (!b.moodleUserIds?.length || (b.role !== 'TEACHER' && b.role !== 'STUDENT')) {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid enrolment', ['moodleUserIds', 'role']);
    }
    for (const id of b.moodleUserIds) {
      const m = memberOf(id, b.role);
      if (!m) return error(404, ApiErrorCode.NOT_FOUND, `Moodle user ${id} not found`);
      const i = list.findIndex((x) => x.moodleUserId === id);
      if (i >= 0) list[i] = m;
      else list.push(m);
    }
    auditLog(user.username, b.role === 'TEACHER' ? 'admin.course.teacher.add' : 'admin.course.student.add', String(params.id));
    return HttpResponse.json(sortMembers(list));
  }),

  route<{ id: string; uid: string }>('admin', 'delete', '/admin/courses/:id/members/:uid', ({ user, params }) => {
    const denied = guard(user, true);
    if (denied) return denied;
    const cid = Number(params.id);
    if (!adminState.members[cid]) return error(404, ApiErrorCode.NOT_FOUND, 'Course not found');
    adminState.members[cid] = adminState.members[cid]!.filter((m) => m.moodleUserId !== Number(params.uid));
    auditLog(user.username, 'admin.course.member.remove', String(cid));
    return new HttpResponse(null, { status: 204 });
  }),

  route('admin', 'get', '/admin/audit', ({ user }) => guard(user, false) ?? HttpResponse.json(adminState.audit)),

  route('admin', 'get', '/admin/devices', ({ user }) => guard(user, false) ?? HttpResponse.json(adminState.devices)),

  route<{ id: string }>('admin', 'delete', '/admin/devices/:id', ({ user, params }) => {
    const denied = guard(user, true);
    if (denied) return denied;
    const d = adminState.devices.find((x) => x.id === params.id);
    if (!d) return error(404, ApiErrorCode.NOT_FOUND, 'Device not found');
    adminState.devices = adminState.devices.filter((x) => x.id !== params.id);
    const owner = adminState.users.find((u) => u.username === d.username);
    if (owner) owner.devices = Math.max(0, owner.devices - 1);
    auditLog(user.username, 'device.revoke', d.id);
    return new HttpResponse(null, { status: 204 });
  }),

  route('admin', 'get', '/admin/config', ({ user }) => guard(user, false) ?? HttpResponse.json(adminState.config)),

  route('admin', 'patch', '/admin/config', async ({ user, request }) => {
    const denied = guard(user, true);
    if (denied) return denied;
    const b = await jsonBody<UpdateServerConfigRequest>(request);
    if (b.autoSyncIntervalSec !== undefined) {
      if (typeof b.autoSyncIntervalSec !== 'number' || b.autoSyncIntervalSec < 60 || b.autoSyncIntervalSec > 86_400) {
        return error(400, ApiErrorCode.VALIDATION_FAILED, 'autoSyncIntervalSec must be between 60 and 86400', ['autoSyncIntervalSec']);
      }
      adminState.config.autoSyncIntervalSec = b.autoSyncIntervalSec;
    }
    if (b.announcement !== undefined) {
      const text = typeof b.announcement === 'string' ? b.announcement.trim() : null;
      if (text && text.length > 500) return error(400, ApiErrorCode.VALIDATION_FAILED, 'announcement too long', ['announcement']);
      adminState.config.announcement = text || null;
    }
    for (const k of ['studentSignupOpen', 'teacherApplicationsOpen'] as const) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== 'boolean') return error(400, ApiErrorCode.VALIDATION_FAILED, `${k} must be a boolean`, [k]);
      adminState.config[k] = b[k];
    }
    auditLog(user.username, 'config.update', Object.keys(b).join(',') || null);
    return HttpResponse.json(adminState.config);
  }),

  route('admin', 'put', '/admin/config/server-token', async ({ user, request }) => {
    const denied = guard(user, true);
    if (denied) return denied;
    const b = await jsonBody<SetServerTokenRequest>(request);
    if (!b.token || b.token.trim().length < 16) {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'Token invalide', ['token']);
    }
    adminState.config.serverTokenSet = true;
    adminState.config.serverTokenUsername = user.username;
    adminState.config.serverTokenSetAt = new Date().toISOString();
    auditLog(user.username, 'config.server_token', null);
    return HttpResponse.json(adminState.config);
  }),
];
