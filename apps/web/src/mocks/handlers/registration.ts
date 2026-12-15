/**
 * Self-registration mocks (ADR-013): student sign-up, teacher applications
 * (KYC), the course catalogue and enrolment requests. State lives in
 * mocks/data/registration.ts (resetRegistrationState()).
 */
import {
  ApiErrorCode,
  UserRole,
  enrolmentWindowStatus,
  isStrongPassword,
  MOODLE_USERNAME_PATTERN,
  type ApproveTeacherApplicationRequest,
  type BulkDecideEnrolmentRequests,
  type BulkDecisionItemDto,
  type CatalogueCourseDto,
  type CreateEnrolmentRequest,
  type DecideEnrolmentRequest,
  type EnrolmentRequestDto,
  type EnrolmentWindowDto,
  type EnrolmentWindowStateDto,
  type RejectTeacherApplicationRequest,
  type ReviewableCourseDto,
  type StudentSignupRequest,
  type TeacherApplicationDto,
  type TeacherApplicationReceiptDto,
  type TeacherApplicationSummaryDto,
  type TeacherDocumentKind,
  type UpdateEnrolmentWindowRequest,
} from '@mc/types';
import { db } from '../db.ts';
import { adminState, auditLog } from '../data/admin.ts';
import { registrationState as st, regId, type MockApplication, type MockEnrolmentRequest, type MockWindow } from '../data/registration.ts';
import { error, HttpResponse, jsonBody, route, type MockRoute } from '../http.ts';
import type { MockUser } from '../data/seed.ts';
import { loginResponse } from './auth.ts';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9 ().-]{6,25}$/;
const MAX_BYTES = 10 * 1024 * 1024;

/** Effective role (the admin table wins, like the admin mocks). */
function roleOf(user: MockUser): UserRole {
  return adminState.users.find((u) => u.username === user.username)?.role ?? user.role;
}
const isAdminRole = (r: UserRole) => r === UserRole.ADMIN || r === UserRole.SUPERADMIN;

function closed(kind: 'students' | 'teachers'): Response | null {
  const c = adminState.config;
  const open = kind === 'students' ? c.studentSignupOpen !== false : c.teacherApplicationsOpen !== false;
  return c.serverTokenSet && open ? null : error(403, ApiErrorCode.REGISTRATION_CLOSED, 'Registration is closed');
}

function conflictFor(username: string, email: string): Response | null {
  const pending = st.applications.filter((a) => a.status === 'PENDING');
  const takenUser =
    db.users.some((u) => u.username === username) ||
    adminState.users.some((u) => u.username === username) ||
    pending.some((a) => a.username === username);
  if (takenUser) return error(409, ApiErrorCode.CONFLICT, 'Username already taken', ['username']);
  const takenEmail = db.users.some((u) => u.email.toLowerCase() === email) || pending.some((a) => a.email.toLowerCase() === email);
  if (takenEmail) return error(409, ApiErrorCode.CONFLICT, 'E-mail already used', ['email']);
  return null;
}

function identityProblems(b: Partial<StudentSignupRequest>): string[] {
  const p: string[] = [];
  if (!b.firstname?.trim()) p.push('firstname');
  if (!b.lastname?.trim()) p.push('lastname');
  if (!b.email || !EMAIL.test(b.email.trim())) p.push('email');
  if (!b.username || !MOODLE_USERNAME_PATTERN.test(b.username.trim().toLowerCase())) p.push('username');
  if (!b.password || !isStrongPassword(b.password)) p.push('password');
  return p;
}

// ---------- catalogue helpers ----------

interface CatalogueEntry {
  moodleId: number;
  fullname: string;
  shortname: string;
  summary: string | null;
  categoryName: string | null;
  startDate: string | null;
  teachers: string[];
  teacherIds: number[];
  memberIds: number[];
}

function catalogueCourses(): CatalogueEntry[] {
  const fromAdmin = adminState.courses
    .filter((c) => c.visible)
    .map((c): CatalogueEntry => {
      const members = adminState.members[c.moodleId] ?? [];
      const teachers = members.filter((m) => m.role === 'TEACHER');
      return {
        moodleId: c.moodleId,
        fullname: c.fullname,
        shortname: c.shortname,
        summary: null,
        categoryName: adminState.categories.find((x) => x.id === c.categoryId)?.name ?? null,
        startDate: c.startDate,
        teachers: teachers.map((m) => m.name),
        teacherIds: teachers.map((m) => m.moodleUserId),
        memberIds: members.map((m) => m.moodleUserId),
      };
    });
  const extra = st.courses.map(
    (c): CatalogueEntry => ({
      moodleId: c.moodleId,
      fullname: c.fullname,
      shortname: c.shortname,
      summary: c.summary,
      categoryName: c.categoryName,
      startDate: c.startDate,
      teachers: c.teachers,
      teacherIds: c.teacherIds,
      memberIds: [],
    }),
  );
  return [...fromAdmin, ...extra].map((c) => ({ ...c, memberIds: [...c.memberIds, ...(st.enrolled[c.moodleId] ?? [])] }));
}

const isMember = (c: CatalogueEntry, user: MockUser) => c.memberIds.includes(user.moodleUserId) || c.teacherIds.includes(user.moodleUserId);
const dto = ({ requesterUserId: _r, ...r }: MockEnrolmentRequest): EnrolmentRequestDto => r;
const mine = (user: MockUser) => st.requests.filter((r) => r.requesterUserId === user.id);

/** Courses whose pending requests this user may decide. */
function canReview(user: MockUser, moodleCourseId: number): boolean {
  if (isAdminRole(roleOf(user))) return true;
  const c = catalogueCourses().find((x) => x.moodleId === moodleCourseId);
  return !!c && c.teacherIds.includes(user.moodleUserId);
}

function pendingRequest(user: MockUser, id: string): MockEnrolmentRequest | Response {
  const r = st.requests.find((x) => x.id === id);
  if (!r) return error(404, ApiErrorCode.NOT_FOUND, 'Request not found');
  if (!canReview(user, r.moodleCourseId)) return error(403, ApiErrorCode.FORBIDDEN, 'Not a teacher of this course');
  if (r.status !== 'PENDING') return error(409, ApiErrorCode.CONFLICT, 'Request already decided', ['status']);
  return r;
}

function approve(r: MockEnrolmentRequest, user: MockUser) {
  r.status = 'APPROVED';
  r.decidedAt = new Date().toISOString();
  r.decidedBy = user.name;
  (st.enrolled[r.moodleCourseId] ??= []).push(r.requester.moodleUserId);
  auditLog(user.username, 'enrolment_request.approve', `${r.requester.username}@${r.moodleCourseId}`);
}

function reject(r: MockEnrolmentRequest, user: MockUser, reason: string | undefined) {
  r.status = 'REJECTED';
  r.decidedAt = new Date().toISOString();
  r.decidedBy = user.name;
  r.reason = reason?.trim() || null;
  auditLog(user.username, 'enrolment_request.reject', `${r.requester.username}@${r.moodleCourseId}`);
}

// ---------- enrolment periods (ADR-014) ----------

function windowState(w: MockWindow | undefined): EnrolmentWindowStateDto {
  const status = enrolmentWindowStatus(w);
  return { status, accepting: status === 'OPEN', opensAt: w?.opensAt ?? null, closesAt: w?.closesAt ?? null };
}

function windowDto(moodleCourseId: number): EnrolmentWindowDto {
  const w = st.windows[moodleCourseId];
  return { moodleCourseId, open: w?.open ?? true, ...windowState(w), updatedBy: w?.updatedBy ?? null, updatedAt: w?.updatedAt ?? null };
}

/** Same rights as deciding: teachers of the course, ADMIN / SUPERADMIN; 404 for an unknown course. */
function canManageWindow(user: MockUser, moodleCourseId: number): Response | null {
  if (!catalogueCourses().some((c) => c.moodleId === moodleCourseId)) return error(404, ApiErrorCode.NOT_FOUND, 'Course not found');
  return canReview(user, moodleCourseId) ? null : error(403, ApiErrorCode.FORBIDDEN, 'Not a teacher of this course');
}

const isIso = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !Number.isNaN(Date.parse(v)));

// ---------- teacher applications helpers ----------

const summary = (a: MockApplication): TeacherApplicationSummaryDto => ({
  id: a.id, status: a.status, firstname: a.firstname, lastname: a.lastname, email: a.email, username: a.username,
  institution: a.institution, createdAt: a.createdAt, decidedAt: a.decidedAt, decidedBy: a.decidedBy,
});
const detail = ({ password: _p, ...a }: MockApplication): TeacherApplicationDto => a;

function superOnly(user: MockUser): Response | null {
  return roleOf(user) === UserRole.SUPERADMIN ? null : error(403, ApiErrorCode.FORBIDDEN, 'SUPERADMIN only');
}

function closeApplication(a: MockApplication, user: MockUser) {
  for (const d of a.documents) delete st.documents[d.id];
  a.documents = [];
  a.password = null;
  a.decidedAt = new Date().toISOString();
  a.decidedBy = user.username;
  a.documentsDeletedAt = a.decidedAt;
}

/**
 * Login check for pending/refused applicants (used by the /auth/login mock):
 * the real server verifies the password before answering.
 */
export function applicationLoginStatus(username: string): Response | null {
  const a = [...st.applications].reverse().find((x) => x.username === username && x.status !== 'APPROVED');
  if (!a) return null;
  if (a.status === 'PENDING') return error(403, ApiErrorCode.REGISTRATION_PENDING, 'Application pending');
  return error(403, ApiErrorCode.REGISTRATION_REJECTED, 'Application rejected', a.reason ? [a.reason] : []);
}

/** Courses a self-registered mock student follows (null = the seeded "all courses" world). */
export function selfRegisteredCourseIds(user: MockUser): Set<number> | null {
  if (!user.id.startsWith('u-self-')) return null;
  return new Set(Object.entries(st.enrolled).filter(([, ids]) => ids.includes(user.moodleUserId)).map(([cid]) => Number(cid)));
}

export const registrationRoutes: MockRoute[] = [
  // ---------- public sign-up ----------
  route('registration', 'post', '/registration/students', async ({ request }) => {
    const shut = closed('students');
    if (shut) return shut;
    const b = await jsonBody<StudentSignupRequest>(request);
    const problems = identityProblems(b);
    if (problems.length) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid sign-up', problems);
    const username = b.username!.trim().toLowerCase();
    const email = b.email!.trim().toLowerCase();
    const taken = conflictFor(username, email);
    if (taken) return taken;
    const user: MockUser = {
      id: `u-self-${username.replace(/[^a-z0-9]/g, '-')}`,
      moodleUserId: st.nextMoodleUserId++,
      username,
      name: `${b.firstname!.trim()} ${b.lastname!.trim()}`,
      role: UserRole.STUDENT,
      moodleTokenExpired: false,
      email,
      idNumber: '',
    };
    db.users.push(user);
    auditLog(username, 'registration.student.signup', username);
    return HttpResponse.json(loginResponse(user), { status: 201 });
  }, { auth: false }),

  route('registration', 'post', '/registration/teachers', async ({ request }) => {
    const shut = closed('teachers');
    if (shut) return shut;
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'multipart/form-data expected');
    }
    const field = (k: string) => (typeof form.get(k) === 'string' ? (form.get(k) as string) : '');
    const b = {
      firstname: field('firstname'), lastname: field('lastname'), email: field('email'), username: field('username'), password: field('password'),
      phone: field('phone'), institution: field('institution'), subjects: field('subjects'), message: field('message'),
    };
    const problems = identityProblems(b);
    if (!PHONE.test(b.phone.trim())) problems.push('phone');
    if (!b.institution.trim()) problems.push('institution');
    if (!b.subjects.trim()) problems.push('subjects');
    const files: { kind: TeacherDocumentKind; file: File }[] = [];
    for (const kind of ['identity', 'credential', 'other'] as const) {
      const f = form.get(kind);
      if (f instanceof File && f.size > 0) {
        const okType = ['application/pdf', 'image/png', 'image/jpeg'].includes(f.type) || /\.(pdf|png|jpe?g)$/i.test(f.name);
        if (!okType) problems.push(`${kind} must be a PDF, JPEG or PNG file`);
        else if (f.size > MAX_BYTES) problems.push(`${kind} is too large`);
        else files.push({ kind, file: f });
      } else if (kind !== 'other') problems.push(`${kind} is required`);
    }
    if (problems.length) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid application', problems);
    const username = b.username.trim().toLowerCase();
    const taken = conflictFor(username, b.email.trim().toLowerCase());
    if (taken) return taken;
    const documents = await Promise.all(
      files.map(async ({ kind, file }) => {
        const id = regId('doc');
        const mimeType = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg');
        st.documents[id] = { bytes: new Uint8Array(await file.arrayBuffer()), mimeType };
        return { id, kind, filename: file.name, mimeType, size: file.size };
      }),
    );
    const app: MockApplication = {
      id: regId('app'), status: 'PENDING', firstname: b.firstname.trim(), lastname: b.lastname.trim(), email: b.email.trim(), username,
      phone: b.phone.trim(), institution: b.institution.trim(), subjects: b.subjects.trim(), message: b.message.trim() || null,
      createdAt: new Date().toISOString(), decidedAt: null, decidedBy: null, reason: null, moodleUserId: null,
      documents, documentsDeletedAt: null, password: b.password,
    };
    st.applications.push(app);
    const receipt: TeacherApplicationReceiptDto = { id: app.id, username, submittedAt: app.createdAt };
    return HttpResponse.json(receipt, { status: 201 });
  }, { auth: false }),

  // ---------- catalogue & requests ----------
  route('registration', 'get', '/catalogue/courses', ({ user }) => {
    const r = roleOf(user);
    if (r !== UserRole.STUDENT && r !== UserRole.TEACHER) return error(403, ApiErrorCode.FORBIDDEN, 'Students and teachers only');
    const own = mine(user);
    const list: CatalogueCourseDto[] = catalogueCourses()
      .filter((c) => !isMember(c, user))
      .map(({ teacherIds: _t, memberIds: _m, ...c }) => {
        const latest = own.filter((x) => x.moodleCourseId === c.moodleId && x.status !== 'APPROVED').at(-1);
        return { ...c, request: latest ? dto(latest) : null, window: windowState(st.windows[c.moodleId]) };
      });
    return HttpResponse.json(list);
  }),

  route('registration', 'get', '/enrolment-requests', ({ user }) =>
    HttpResponse.json([...mine(user)].reverse().map(dto)),
  ),

  route('registration', 'post', '/enrolment-requests', async ({ user, request }) => {
    const r = roleOf(user);
    if (r !== UserRole.STUDENT && r !== UserRole.TEACHER) return error(403, ApiErrorCode.FORBIDDEN, 'Students and teachers only');
    const b = await jsonBody<CreateEnrolmentRequest>(request);
    if (typeof b.moodleCourseId !== 'number') return error(400, ApiErrorCode.VALIDATION_FAILED, 'moodleCourseId is required', ['moodleCourseId']);
    if (b.message && b.message.length > 500) return error(400, ApiErrorCode.VALIDATION_FAILED, 'message too long', ['message']);
    const course = catalogueCourses().find((c) => c.moodleId === b.moodleCourseId);
    if (!course) return error(404, ApiErrorCode.NOT_FOUND, 'Course not found');
    if (isMember(course, user)) return error(409, ApiErrorCode.CONFLICT, 'Already enrolled', ['enrolled']);
    if (mine(user).some((x) => x.moodleCourseId === course.moodleId && x.status === 'PENDING')) {
      return error(409, ApiErrorCode.CONFLICT, 'A request is already pending', ['pending']);
    }
    const status = enrolmentWindowStatus(st.windows[course.moodleId]);
    if (status !== 'OPEN') return error(403, ApiErrorCode.ENROLMENT_CLOSED, 'This course is not accepting enrolment requests now', [status]);
    const created: MockEnrolmentRequest = {
      id: regId('req'), moodleCourseId: course.moodleId, courseName: course.fullname, courseShortName: course.shortname,
      requester: { moodleUserId: user.moodleUserId, name: user.name, username: user.username }, requesterUserId: user.id,
      message: b.message?.trim() || null, status: 'PENDING', decidedBy: null, decidedAt: null, reason: null, createdAt: new Date().toISOString(),
    };
    st.requests.push(created);
    return HttpResponse.json(dto(created), { status: 201 });
  }),

  route<{ id: string }>('registration', 'post', '/enrolment-requests/:id/cancel', ({ user, params }) => {
    const r = st.requests.find((x) => x.id === params.id && x.requesterUserId === user.id);
    if (!r) return error(404, ApiErrorCode.NOT_FOUND, 'Request not found');
    if (r.status !== 'PENDING') return error(409, ApiErrorCode.CONFLICT, 'Request already decided', ['status']);
    r.status = 'CANCELLED';
    r.decidedAt = new Date().toISOString();
    return HttpResponse.json(dto(r));
  }),

  route('registration', 'get', '/enrolment-requests/review', ({ user, request }) => {
    const r = roleOf(user);
    if (r !== UserRole.TEACHER && !isAdminRole(r)) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
    const params = new URL(request.url).searchParams;
    const q = params.get('moodleCourseId');
    const cid = q ? Number(q) : null;
    const decided = params.get('status') === 'DECIDED';
    const list = st.requests
      .filter((x) => (decided ? x.status === 'APPROVED' || x.status === 'REJECTED' : x.status === 'PENDING'))
      .filter((x) => (cid === null || x.moodleCourseId === cid) && canReview(user, x.moodleCourseId))
      .sort((a, b) => (decided ? (b.decidedAt ?? '').localeCompare(a.decidedAt ?? '') : a.createdAt.localeCompare(b.createdAt)));
    return HttpResponse.json(list.slice(0, decided ? 200 : undefined).map(dto));
  }),

  route('registration', 'post', '/enrolment-requests/bulk', async ({ user, request }) => {
    const r = roleOf(user);
    if (r !== UserRole.TEACHER && !isAdminRole(r)) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
    const b = await jsonBody<BulkDecideEnrolmentRequests>(request);
    if (b.action !== 'APPROVE' && b.action !== 'REJECT') return error(400, ApiErrorCode.VALIDATION_FAILED, 'action must be APPROVE or REJECT', ['action']);
    if (!Array.isArray(b.ids) || b.ids.length === 0 || b.ids.length > 100) return error(400, ApiErrorCode.VALIDATION_FAILED, 'ids must hold 1 to 100 ids', ['ids']);
    if (b.reason && b.reason.length > 500) return error(400, ApiErrorCode.VALIDATION_FAILED, 'reason too long', ['reason']);
    const results: BulkDecisionItemDto[] = [];
    for (const id of [...new Set(b.ids)]) {
      const x = pendingRequest(user, id);
      if (x instanceof Response) {
        const body = (await x.json()) as { code: string; message: string };
        results.push({ id, ok: false, request: null, code: body.code, message: body.message });
        continue;
      }
      if (b.action === 'APPROVE') approve(x, user);
      else reject(x, user, b.reason);
      results.push({ id, ok: true, request: dto(x), code: null, message: null });
    }
    const succeeded = results.filter((x) => x.ok).length;
    return HttpResponse.json({ results, succeeded, failed: results.length - succeeded });
  }),

  // ---------- enrolment periods (ADR-014) ----------
  route('registration', 'get', '/enrolment-windows', ({ user }) => {
    const r = roleOf(user);
    if (r !== UserRole.TEACHER && !isAdminRole(r)) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
    const list: ReviewableCourseDto[] = catalogueCourses()
      .filter((c) => canReview(user, c.moodleId))
      .sort((a, b) => a.fullname.localeCompare(b.fullname, 'fr'))
      .map((c) => ({
        moodleCourseId: c.moodleId,
        fullname: c.fullname,
        shortname: c.shortname,
        pending: st.requests.filter((x) => x.moodleCourseId === c.moodleId && x.status === 'PENDING').length,
        window: windowDto(c.moodleId),
      }));
    return HttpResponse.json(list);
  }),

  route<{ id: string }>('registration', 'get', '/enrolment-windows/:id', ({ user, params }) => {
    const r = roleOf(user);
    if (r !== UserRole.TEACHER && !isAdminRole(r)) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
    const cid = Number(params.id);
    return canManageWindow(user, cid) ?? HttpResponse.json(windowDto(cid));
  }),

  route<{ id: string }>('registration', 'put', '/enrolment-windows/:id', async ({ user, params, request }) => {
    const r = roleOf(user);
    if (r !== UserRole.TEACHER && !isAdminRole(r)) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
    const cid = Number(params.id);
    const b = await jsonBody<UpdateEnrolmentWindowRequest>(request);
    if (typeof b.open !== 'boolean' || !isIso(b.opensAt) || !isIso(b.closesAt)) {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid enrolment period', ['open', 'opensAt', 'closesAt']);
    }
    if (b.opensAt && b.closesAt && Date.parse(b.closesAt) <= Date.parse(b.opensAt)) {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'closesAt must be after opensAt', ['closesAt must be after opensAt']);
    }
    const denied = canManageWindow(user, cid);
    if (denied) return denied;
    st.windows[cid] = {
      open: b.open,
      opensAt: b.opensAt ? new Date(b.opensAt).toISOString() : null,
      closesAt: b.closesAt ? new Date(b.closesAt).toISOString() : null,
      updatedBy: user.name,
      updatedAt: new Date().toISOString(),
    };
    auditLog(user.username, 'enrolment_window.update', String(cid));
    return HttpResponse.json(windowDto(cid));
  }),

  route<{ id: string }>('registration', 'post', '/enrolment-requests/:id/approve', ({ user, params }) => {
    const r = pendingRequest(user, params.id);
    if (r instanceof Response) return r;
    approve(r, user);
    return HttpResponse.json(dto(r));
  }),

  route<{ id: string }>('registration', 'post', '/enrolment-requests/:id/reject', async ({ user, params, request }) => {
    const r = pendingRequest(user, params.id);
    if (r instanceof Response) return r;
    const b = await jsonBody<DecideEnrolmentRequest>(request);
    if (b.reason && b.reason.length > 500) return error(400, ApiErrorCode.VALIDATION_FAILED, 'reason too long', ['reason']);
    reject(r, user, b.reason);
    return HttpResponse.json(dto(r));
  }),

  // ---------- SUPERADMIN: teacher applications ----------
  route('registration', 'get', '/admin/teacher-applications', ({ user, request }) => {
    const denied = superOnly(user);
    if (denied) return denied;
    const status = new URL(request.url).searchParams.get('status') === 'DECIDED' ? 'DECIDED' : 'PENDING';
    const list = st.applications
      .filter((a) => (status === 'PENDING' ? a.status === 'PENDING' : a.status !== 'PENDING'))
      .sort((a, b) => (status === 'PENDING' ? a.createdAt.localeCompare(b.createdAt) : (b.decidedAt ?? '').localeCompare(a.decidedAt ?? '')));
    return HttpResponse.json(list.map(summary));
  }),

  route<{ id: string }>('registration', 'get', '/admin/teacher-applications/:id', ({ user, params }) => {
    const denied = superOnly(user);
    if (denied) return denied;
    const a = st.applications.find((x) => x.id === params.id);
    return a ? HttpResponse.json(detail(a)) : error(404, ApiErrorCode.NOT_FOUND, 'Application not found');
  }),

  route<{ id: string; docId: string }>('registration', 'get', '/admin/teacher-applications/:id/documents/:docId', ({ user, params }) => {
    const denied = superOnly(user);
    if (denied) return denied;
    const a = st.applications.find((x) => x.id === params.id);
    const d = a?.documents.some((x) => x.id === params.docId) ? st.documents[params.docId] : undefined;
    if (!d) return error(404, ApiErrorCode.NOT_FOUND, 'Document not found');
    return new HttpResponse(d.bytes.slice().buffer as ArrayBuffer, {
      headers: { 'Content-Type': d.mimeType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }),

  route<{ id: string }>('registration', 'post', '/admin/teacher-applications/:id/approve', async ({ user, params, request }) => {
    const denied = superOnly(user);
    if (denied) return denied;
    const a = st.applications.find((x) => x.id === params.id);
    if (!a) return error(404, ApiErrorCode.NOT_FOUND, 'Application not found');
    if (a.status !== 'PENDING') return error(409, ApiErrorCode.CONFLICT, 'Application already decided', ['status']);
    if (!adminState.config.serverTokenSet) return error(409, ApiErrorCode.CONFLICT, 'Le token du serveur Moodle n’est pas configuré');
    const b = await jsonBody<ApproveTeacherApplicationRequest>(request);
    const moodleUserId = st.nextMoodleUserId++;
    const name = `${a.firstname} ${a.lastname}`;
    db.users.push({
      id: `u-self-${a.username.replace(/[^a-z0-9]/g, '-')}`, moodleUserId, username: a.username, name, role: UserRole.TEACHER,
      moodleTokenExpired: false, email: a.email.toLowerCase(), idNumber: '',
    });
    adminState.users.push({
      id: `u-self-${a.username.replace(/[^a-z0-9]/g, '-')}`, moodleUserId, username: a.username, name, role: UserRole.TEACHER,
      detectedRole: UserRole.STUDENT, roleOverridden: true, devices: 0, lastLoginAt: null, moodleTokenExpired: false,
    });
    let warning: string | null = null;
    for (const cid of b.courseMoodleIds ?? []) {
      const course = adminState.courses.find((c) => c.moodleId === cid);
      if (!course || !course.visible) {
        warning = 'Le compte est créé mais l’affectation à un cours a échoué.';
        continue;
      }
      (adminState.members[cid] ??= []).push({ moodleUserId, name, email: a.email, role: 'TEACHER' });
    }
    a.status = 'APPROVED';
    a.moodleUserId = moodleUserId;
    closeApplication(a, user);
    auditLog(user.username, 'admin.teacher_application.approve', a.username);
    return HttpResponse.json({ ...detail(a), warning });
  }),

  route<{ id: string }>('registration', 'post', '/admin/teacher-applications/:id/reject', async ({ user, params, request }) => {
    const denied = superOnly(user);
    if (denied) return denied;
    const a = st.applications.find((x) => x.id === params.id);
    if (!a) return error(404, ApiErrorCode.NOT_FOUND, 'Application not found');
    if (a.status !== 'PENDING') return error(409, ApiErrorCode.CONFLICT, 'Application already decided', ['status']);
    const b = await jsonBody<RejectTeacherApplicationRequest>(request);
    const reason = b.reason?.trim() ?? '';
    if (reason.length < 3 || reason.length > 500) return error(400, ApiErrorCode.VALIDATION_FAILED, 'reason is required', ['reason']);
    a.status = 'REJECTED';
    a.reason = reason;
    closeApplication(a, user);
    auditLog(user.username, 'admin.teacher_application.reject', a.username);
    return HttpResponse.json(detail(a));
  }),
];

/** Pending applications for the admin overview (null for ADMIN: KYC is SUPERADMIN-only). */
export function pendingApplicationsFor(user: MockUser): number | null {
  return roleOf(user) === UserRole.SUPERADMIN ? st.applications.filter((a) => a.status === 'PENDING').length : null;
}
