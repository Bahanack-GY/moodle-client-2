import {
  ApiErrorCode,
  SubmissionState,
  UserRole,
  type GradeSubmissionRequest,
  type SaveSubmissionRequest,
  type SubmissionDto,
} from '@mc/types';
import { db } from '../db.ts';
import { error, HttpResponse, isLocalTier, jsonBody, route, type MockRoute } from '../http.ts';
import type { AssignmentView } from '../../api/types.ts';
import type { MockUser } from '../data/seed.ts';
import { courseIdsFor } from './courses.ts';

/** Teachers don't have "their own" submission. */
function view(a: AssignmentView, user: MockUser): AssignmentView {
  return user.role === UserRole.TEACHER ? { ...a, submission: null } : a;
}

function find(id: string, user: MockUser) {
  const a = db.assignments.find((x) => x.id === id);
  return a && courseIdsFor(user).has(a.courseId) ? a : null;
}

function ensureSubmission(a: AssignmentView, request: Request): SubmissionDto {
  if (!a.submission) {
    a.submission = {
      id: `sub-${a.id}`, state: SubmissionState.DRAFT, submissionText: '', grade: null, feedback: null,
      sync: isLocalTier(request) ? 'pending' : 'synced', updatedAt: new Date().toISOString(), files: [],
    };
  }
  return a.submission;
}

let uploadSeq = 0;

export const assignmentRoutes: MockRoute[] = [
  route('assignments', 'get', '/assignments', ({ request, user }) => {
    const courseId = new URL(request.url).searchParams.get('courseId');
    const ids = courseIdsFor(user);
    return HttpResponse.json(
      db.assignments.filter((a) => ids.has(a.courseId) && (!courseId || a.courseId === courseId)).map((a) => view(a, user)),
    );
  }),

  route<{ id: string }>('assignments', 'get', '/assignments/:id', ({ params, user }) => {
    const a = find(params.id, user);
    return a ? HttpResponse.json(view(a, user)) : error(404, ApiErrorCode.NOT_FOUND, 'Assignment not found');
  }),

  route<{ id: string }>('assignments', 'put', '/assignments/:id/submission', async ({ params, request, user }) => {
    const a = find(params.id, user);
    if (!a) return error(404, ApiErrorCode.NOT_FOUND, 'Assignment not found');
    if (user.role !== UserRole.STUDENT) return error(403, ApiErrorCode.FORBIDDEN, 'Students only');
    const body = await jsonBody<SaveSubmissionRequest>(request);
    if (body.state !== 'DRAFT' && body.state !== 'SUBMITTED') {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'state must be DRAFT or SUBMITTED', ['state']);
    }
    const prev = a.submission;
    if (prev && prev.state !== SubmissionState.DRAFT) return error(409, ApiErrorCode.CONFLICT, 'Already submitted');
    const local = isLocalTier(request);
    const next: SubmissionDto = {
      id: prev?.id ?? `sub-${a.id}`,
      state: body.state === 'SUBMITTED' ? SubmissionState.SUBMITTED : SubmissionState.DRAFT,
      submissionText: body.submissionText ?? '',
      grade: null,
      feedback: null,
      // Desktop writes go to the local outbox; web writes go straight through central.
      sync: local ? 'pending' : 'synced',
      updatedAt: new Date().toISOString(),
      files: (prev?.files ?? []).map((f) => ({ ...f, pending: local && f.pending })),
    };
    a.submission = next;
    return HttpResponse.json(next);
  }),

  route<{ id: string }>('assignments', 'post', '/assignments/:id/submission/files', async ({ params, request, user }) => {
    const a = find(params.id, user);
    if (!a) return error(404, ApiErrorCode.NOT_FOUND, 'Assignment not found');
    if (user.role !== UserRole.STUDENT) return error(403, ApiErrorCode.FORBIDDEN, 'Students only');
    const fd = await request.formData();
    const f = fd.get('file');
    if (!f || typeof f === 'string') return error(400, ApiErrorCode.VALIDATION_FAILED, 'file is required', ['file']);
    const s = ensureSubmission(a, request);
    if (s.state !== SubmissionState.DRAFT) return error(409, ApiErrorCode.CONFLICT, 'Already submitted');
    if (s.files.length >= a.maxFiles) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Too many files', ['maxFiles']);
    uploadSeq += 1;
    const file = f as File;
    s.files = [...s.files, { id: `up-${uploadSeq}`, filename: file.name, fileSize: file.size, mimeType: file.type || null, pending: isLocalTier(request) }];
    s.updatedAt = new Date().toISOString();
    return HttpResponse.json(s, { status: 201 });
  }),

  route<{ id: string; fileId: string }>('assignments', 'delete', '/assignments/:id/submission/files/:fileId', ({ params, user }) => {
    const a = find(params.id, user);
    if (!a?.submission) return error(404, ApiErrorCode.NOT_FOUND, 'Submission not found');
    if (a.submission.state !== SubmissionState.DRAFT) return error(409, ApiErrorCode.CONFLICT, 'Already submitted');
    a.submission.files = a.submission.files.filter((f) => f.id !== params.fileId);
    return HttpResponse.json(a.submission);
  }),

  // --- teacher grading ---
  route('assignments', 'get', '/grading/queue', ({ request, user }) => {
    if (user.role !== UserRole.TEACHER) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
    const assignmentId = new URL(request.url).searchParams.get('assignmentId');
    return HttpResponse.json(db.grading.filter((g) => !assignmentId || g.assignmentId === assignmentId));
  }),

  route<{ submissionId: string }>('assignments', 'put', '/grading/:submissionId', async ({ params, request, user }) => {
    if (user.role !== UserRole.TEACHER) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
    const g = db.grading.find((x) => x.submissionId === params.submissionId);
    if (!g) return error(404, ApiErrorCode.NOT_FOUND, 'Submission not found');
    const body = await jsonBody<GradeSubmissionRequest>(request);
    if (typeof body.grade !== 'number' || Number.isNaN(body.grade) || body.grade < 0 || body.grade > g.maxGrade) {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'grade out of range', ['grade']);
    }
    g.grade = body.grade;
    g.feedback = body.feedback ?? null;
    g.state = SubmissionState.GRADED;
    g.sync = isLocalTier(request) ? 'pending' : 'synced';
    return HttpResponse.json(g);
  }),
];
