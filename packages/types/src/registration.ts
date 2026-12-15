// ---------------------------------------------------------------------------
// Self-registration (ADR-013): students sign up and ask to join courses (the
// course's teacher decides); teachers apply with identity documents (KYC) and
// a Superadmin decides. Central/web only; the desktop relays these routes.
//
// Public (no session):
//   POST /registration/students            StudentSignupRequest -> LoginResponse (201)
//   POST /registration/teachers            multipart: TeacherApplicationRequest fields
//                                          + files identity, credential, other? -> TeacherApplicationReceiptDto (201)
// Signed in:
//   GET  /catalogue/courses                (any role)  -> CatalogueCourseDto[]
//   GET  /enrolment-requests               (mine)      -> EnrolmentRequestDto[]
//   POST /enrolment-requests               CreateEnrolmentRequest -> EnrolmentRequestDto (201)
//   POST /enrolment-requests/:id/cancel    (the requester, PENDING only) -> EnrolmentRequestDto
//   GET  /enrolment-requests/review?moodleCourseId=&status=PENDING|DECIDED
//                                          (teachers of the course, ADMIN; no course = every course
//                                          the caller may review) -> EnrolmentRequestDto[]
//   POST /enrolment-requests/:id/approve   (teacher of the course, ADMIN) -> EnrolmentRequestDto
//   POST /enrolment-requests/:id/reject    DecideEnrolmentRequest -> EnrolmentRequestDto
//   POST /enrolment-requests/bulk          BulkDecideEnrolmentRequests -> BulkDecisionResultDto (per-item results)
// Enrolment periods (ADR-014; teachers of the course, ADMIN / SUPERADMIN):
//   GET  /enrolment-windows                -> ReviewableCourseDto[] (courses the caller may review + window + pending count)
//   GET  /enrolment-windows/:moodleCourseId -> EnrolmentWindowDto
//   PUT  /enrolment-windows/:moodleCourseId UpdateEnrolmentWindowRequest -> EnrolmentWindowDto
//   POST /enrolment-requests outside the period -> 403 ENROLMENT_CLOSED (details[0] = status)
// Superadmin only (KYC data):
//   GET  /admin/teacher-applications?status=PENDING|DECIDED -> TeacherApplicationSummaryDto[]
//   GET  /admin/teacher-applications/:id                    -> TeacherApplicationDto
//   GET  /admin/teacher-applications/:id/documents/:docId   -> the file (inline)
//   POST /admin/teacher-applications/:id/approve  ApproveTeacherApplicationRequest -> TeacherApplicationDto
//   POST /admin/teacher-applications/:id/reject   RejectTeacherApplicationRequest  -> TeacherApplicationDto
// ---------------------------------------------------------------------------

/** Same rule as Moodle's default password policy (8+ chars, upper, lower, digit, symbol). */
export function isStrongPassword(p: string): boolean {
  return p.length >= 8 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);
}

/** Moodle usernames: lowercase letters, digits and . _ - @ */
export const MOODLE_USERNAME_PATTERN = /^[a-z0-9._@-]{2,100}$/;

export interface StudentSignupRequest {
  firstname: string;
  lastname: string;
  email: string;
  username: string;
  password: string;
}

export interface TeacherApplicationRequest {
  firstname: string;
  lastname: string;
  email: string;
  phone: string;
  username: string;
  password: string;
  /** Établissement / département. */
  institution: string;
  /** Matières enseignées (free text). */
  subjects: string;
  message?: string;
}

/** KYC documents. identity and credential are required; other is optional. */
export type TeacherDocumentKind = 'identity' | 'credential' | 'other';
export const TEACHER_DOCUMENT_KINDS: TeacherDocumentKind[] = ['identity', 'credential', 'other'];
export const MAX_REGISTRATION_FILE_BYTES = 10 * 1024 * 1024;
export const REGISTRATION_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;

export interface TeacherApplicationReceiptDto {
  id: string;
  username: string;
  submittedAt: string;
}

export type EnrolmentRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface EnrolmentRequestDto {
  id: string;
  moodleCourseId: number;
  courseName: string;
  courseShortName: string | null;
  /** The student who asked. */
  requester: { moodleUserId: number; name: string; username: string };
  message: string | null;
  status: EnrolmentRequestStatus;
  /** Who decided (teacher or admin name). */
  decidedBy: string | null;
  decidedAt: string | null;
  /** Optional reason given with a refusal. */
  reason: string | null;
  createdAt: string;
}

export interface CreateEnrolmentRequest {
  moodleCourseId: number;
  message?: string;
}

export interface DecideEnrolmentRequest {
  reason?: string;
}

/** A visible Moodle course the student is not in yet, with their latest request for it. */
export interface CatalogueCourseDto {
  moodleId: number;
  fullname: string;
  shortname: string;
  summary: string | null;
  categoryName: string | null;
  startDate: string | null;
  teachers: string[];
  /** The caller's latest request for this course (any status), if any. */
  request: EnrolmentRequestDto | null;
  /** When the course accepts requests (ADR-014). */
  window: EnrolmentWindowStateDto;
}

export type EnrolmentReviewStatus = 'PENDING' | 'DECIDED';

export interface BulkDecideEnrolmentRequests {
  action: 'APPROVE' | 'REJECT';
  /** 1 to 100 request ids. */
  ids: string[];
  /** REJECT only: the same optional reason for every request. */
  reason?: string;
}

export interface BulkDecisionItemDto {
  id: string;
  ok: boolean;
  /** The decided request (ok) or null. */
  request: EnrolmentRequestDto | null;
  /** ApiErrorCode when !ok (FORBIDDEN, CONFLICT, NOT_FOUND, MOODLE_ERROR…). */
  code: string | null;
  message: string | null;
}

export interface BulkDecisionResultDto {
  results: BulkDecisionItemDto[];
  succeeded: number;
  failed: number;
}

// ---------------------------------------------------------------------------
// Enrolment periods (ADR-014)

/**
 * OPEN: requests accepted now (until `closesAt`, or with no end).
 * SCHEDULED: the switch is on but `opensAt` is in the future.
 * ENDED: `closesAt` has passed.
 * CLOSED: the "accept requests" switch is off.
 */
export type EnrolmentWindowStatus = 'OPEN' | 'SCHEDULED' | 'ENDED' | 'CLOSED';

/** What a student needs to know (catalogue). Computed by the server at request time. */
export interface EnrolmentWindowStateDto {
  status: EnrolmentWindowStatus;
  /** status === 'OPEN'. */
  accepting: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export interface EnrolmentWindowDto extends EnrolmentWindowStateDto {
  moodleCourseId: number;
  /** The "accept requests" switch (true when never set). */
  open: boolean;
  /** Who changed it last (null = never configured: always open). */
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface UpdateEnrolmentWindowRequest {
  open: boolean;
  /** ISO date-time or null (no start). */
  opensAt: string | null;
  /** ISO date-time or null (no end); after opensAt when both are set. */
  closesAt: string | null;
}

/** A course whose requests the caller may decide, for the Demandes page. */
export interface ReviewableCourseDto {
  moodleCourseId: number;
  fullname: string;
  shortname: string;
  pending: number;
  window: EnrolmentWindowDto;
}

/** Status of a window at `now` (shared by central, mocks and the UI). */
export function enrolmentWindowStatus(
  w: { open: boolean; opensAt: string | Date | null; closesAt: string | Date | null } | null | undefined,
  now: Date = new Date(),
): EnrolmentWindowStatus {
  if (!w) return 'OPEN';
  if (!w.open) return 'CLOSED';
  const t = now.getTime();
  if (w.opensAt && new Date(w.opensAt).getTime() > t) return 'SCHEDULED';
  if (w.closesAt && new Date(w.closesAt).getTime() <= t) return 'ENDED';
  return 'OPEN';
}

export type TeacherApplicationStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface TeacherApplicationSummaryDto {
  id: string;
  status: TeacherApplicationStatus;
  firstname: string;
  lastname: string;
  email: string;
  username: string;
  institution: string;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
}

export interface TeacherApplicationDocumentDto {
  id: string;
  kind: TeacherDocumentKind;
  filename: string;
  mimeType: string;
  size: number;
}

export interface TeacherApplicationDto extends TeacherApplicationSummaryDto {
  phone: string;
  subjects: string;
  message: string | null;
  reason: string | null;
  /** Moodle account created on approval. */
  moodleUserId: number | null;
  /** Empty once decided: documents are deleted after the decision (privacy). */
  documents: TeacherApplicationDocumentDto[];
  documentsDeletedAt: string | null;
  /** Approve only: the account exists but a follow-up step (course assignment) failed. */
  warning?: string | null;
}

export interface ApproveTeacherApplicationRequest {
  /** Moodle courses to assign the new teacher to (editingteacher). */
  courseMoodleIds?: number[];
}

export interface RejectTeacherApplicationRequest {
  reason: string;
}

/** Public switches shown on the login page (both also need the server token). */
export interface RegistrationOpenDto {
  students: boolean;
  teachers: boolean;
}
