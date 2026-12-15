/**
 * @mc/types — contracts shared across every tier (local backend, central server,
 * web + desktop clients, and the sync engine). Keep this framework-free: plain
 * TypeScript only, no NestJS / React / Prisma imports, so any tier can depend on it.
 */

// ---------------------------------------------------------------------------
// Enums — mirror the Prisma enums in @mc/db so the wire format is stable.
// ---------------------------------------------------------------------------

/** Lifecycle of a locally-held record relative to the server (Moodle via central). */
export enum SyncStatus {
  /** In agreement with the server. */
  SYNCED = 'SYNCED',
  /** Changed locally while offline; awaiting PUSH. */
  PENDING_PUSH = 'PENDING_PUSH',
  /** Diverged on both sides; resolved by the owner-table rule (see @mc/sync). */
  CONFLICT = 'CONFLICT',
}

/** Application roles. SUPERADMIN (M2) is new vs. the previous prototype. */
export enum UserRole {
  STUDENT = 'STUDENT',
  TEACHER = 'TEACHER',
  ADMIN = 'ADMIN',
  SUPERADMIN = 'SUPERADMIN',
}

export enum SubmissionState {
  DRAFT = 'DRAFT',
  SUBMITTED = 'SUBMITTED',
  GRADED = 'GRADED',
}

// ---------------------------------------------------------------------------
// Sync envelope — every syncable entity carries these fields (see @mc/db).
// ---------------------------------------------------------------------------

export interface SyncFields {
  /** Moodle / central id once known. null => created offline, never pushed. */
  serverId: number | null;
  syncStatus: SyncStatus;
  /** server-side last-modified (unix seconds), used by the conflict diagnosis. */
  serverTimemodified: number | null;
  localUpdatedAt: string; // ISO
  lastSyncedAt: string | null; // ISO
}

/** Result of one sync run, surfaced to the UI. */
export interface SyncLogDto {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'RUNNING' | 'SUCCESS' | 'ERROR';
  pushed: number;
  pulled: number;
  conflicts: number;
  errorMessage: string | null;
}

/** Progress event streamed during a sync (SSE/WebSocket). */
export interface SyncProgressEvent {
  syncId: string;
  phase: 'PUSH' | 'PULL';
  step: string;
  current: number;
  total: number;
}

// ---------------------------------------------------------------------------
// Errors — machine-readable codes so clients can react (e.g. S11 reconnect).
// ---------------------------------------------------------------------------

export enum ApiErrorCode {
  /** Wrong Moodle username/password at login or reconnect. */
  INVALID_CREDENTIALS = 'INVALID_CREDENTIALS',
  /** Missing/invalid/expired app session (our JWT). Log in again. */
  UNAUTHENTICATED = 'UNAUTHENTICATED',
  /** Role not allowed for this endpoint. */
  FORBIDDEN = 'FORBIDDEN',
  /** Moodle rejected the stored token (S11): ask for the password, keep local data. */
  MOODLE_REAUTH_REQUIRED = 'MOODLE_REAUTH_REQUIRED',
  /** Moodle could not be reached. Not the user's fault; retry later. */
  MOODLE_UNREACHABLE = 'MOODLE_UNREACHABLE',
  /** Moodle answered with an error we don't map more precisely. */
  MOODLE_ERROR = 'MOODLE_ERROR',
  /** Request body/params failed validation; `details` lists the problems. */
  VALIDATION_FAILED = 'VALIDATION_FAILED',
  /** Desktop: too many wrong passwords for this profile; retry after `details[0]` (ISO time). */
  TOO_MANY_ATTEMPTS = 'TOO_MANY_ATTEMPTS',
  /** Desktop: the central server is needed (e.g. adding a profile) but unreachable. */
  CENTRAL_UNREACHABLE = 'CENTRAL_UNREACHABLE',
  /** Desktop: this device was unlinked from the account; add the profile again. */
  DEVICE_NOT_LINKED = 'DEVICE_NOT_LINKED',
  /** Calls need LiveKit on the central server (not configured) or the network (desktop offline). */
  CALLS_UNAVAILABLE = 'CALLS_UNAVAILABLE',
  NOT_FOUND = 'NOT_FOUND',
  /** The request conflicts with the current state (e.g. editing a submitted assignment). */
  CONFLICT = 'CONFLICT',
  /** Too many requests from this address; slow down. */
  RATE_LIMITED = 'RATE_LIMITED',
  /** Unexpected server error. Never includes internal details. */
  INTERNAL = 'INTERNAL',
  /** Login: this teacher application is still being reviewed (ADR-013). */
  REGISTRATION_PENDING = 'REGISTRATION_PENDING',
  /** Login: this teacher application was refused; `details[0]` holds the reason. */
  REGISTRATION_REJECTED = 'REGISTRATION_REJECTED',
  /** Sign-up / applications are closed by the Superadmin (or not configured). */
  REGISTRATION_CLOSED = 'REGISTRATION_CLOSED',
  /** Enrolment request outside the course's enrolment period (ADR-014); `details[0]` is the window status. */
  ENROLMENT_CLOSED = 'ENROLMENT_CLOSED',
}

export interface ApiErrorBody {
  statusCode: number;
  code: ApiErrorCode | string;
  message: string;
  /** Per-field problems, for VALIDATION_FAILED. */
  details?: string[];
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/** The authenticated user as every tier's guards expose it (request.user). */
export interface AuthUser {
  id: string;
  moodleUserId: number;
  username: string;
  name: string;
  role: UserRole;
  /** true => Moodle rejected the stored token; reconnect before syncing (S11). */
  moodleTokenExpired: boolean;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface LoginResponse {
  accessToken: string;
  /** seconds */
  expiresIn: number;
  user: AuthUser;
}

export interface ReconnectRequest {
  password: string;
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

export interface CourseDto {
  id: string;
  serverId: number | null;
  title: string;
  shortName: string | null;
  summary: string | null;
  categoryName: string | null;
  startDate: string | null;
  endDate: string | null;
  visible: boolean;
  imageUrl: string | null;
  lastSyncedAt: string | null;
  /** Names of the course's teachers (from Moodle roles). */
  teachers: string[];
}

export interface ModuleDto {
  id: string;
  serverId: number | null;
  name: string;
  modType: string;
  visible: boolean;
  description: string | null;
  externalUrl: string | null;
  files: { id: string; filename: string; mimeType: string | null; fileSize: number | null }[];
}

export interface SectionDto {
  id: string;
  serverId: number | null;
  name: string;
  sectionIndex: number;
  summary: string | null;
  visible: boolean;
  modules: ModuleDto[];
}

export interface CourseDetailDto extends CourseDto {
  sections: SectionDto[];
  /** The caller teaches this course (or is an admin): authoring actions are offered (ADR-011). */
  canEdit?: boolean;
}

/**
 * GET /courses/:id/participants: the people enrolled in a course (Moodle
 * enrolments, mirrored for the caller). Teachers first, then by name.
 */
export interface CourseParticipantDto {
  moodleUserId: number;
  name: string;
  /** Only shown to the course's teachers (and admins); null otherwise. */
  email: string | null;
  /** TEACHER for editingteacher / teacher / manager / coursecreator, else STUDENT. */
  role: 'TEACHER' | 'STUDENT';
  isMe: boolean;
}

/** Shared mapping for both tiers. */
export function toParticipantDtos(
  rows: { moodleUserId: number; fullname: string; email: string | null; roles: string[] }[],
  opts: { meMoodleUserId: number; showEmail: boolean; teacherRoles: ReadonlySet<string> },
): CourseParticipantDto[] {
  return rows
    .map((r): CourseParticipantDto => ({
      moodleUserId: r.moodleUserId,
      name: r.fullname,
      email: opts.showEmail ? r.email : null,
      role: r.roles.some((x) => opts.teacherRoles.has(x)) ? 'TEACHER' : 'STUDENT',
      isMe: r.moodleUserId === opts.meMoodleUserId,
    }))
    .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, 'fr') : a.role === 'TEACHER' ? -1 : 1));
}

export interface CourseImportResult {
  courses: number;
  sections: number;
  modules: number;
  files: number;
  removedCourses: number;
}

// ---------------------------------------------------------------------------
// Desktop (local tier) — profiles on a shared device + offline login.
// Same /api/v1 prefix and the same domain routes (/courses, ...) as central,
// so one UI talks to either tier. Only auth differs:
//   central: POST /auth/login  { username, password }           -> LoginResponse
//   local:   GET  /profiles                                     -> LocalProfileDto[]   (public)
//            POST /profiles    { username, password }  (online) -> LocalProfileDto     (public; logs in to central once)
//            POST /auth/login  { profileId, password } (offline)-> LoginResponse
//            DELETE /profiles/:id                               (own profile only; wipes local data)
// ---------------------------------------------------------------------------

export interface LocalProfileDto {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  lastLoginAt: string | null;
  /** Items written on this device and not yet synced (shown on the picker). */
  pendingCount: number;
}

export interface CreateProfileRequest {
  username: string;
  password: string;
}

export interface LocalLoginRequest {
  profileId: string;
  password: string;
}

// ---------------------------------------------------------------------------
// Sync status (desktop: GET /sync/status, POST /sync/now). Drives the always
// visible sync indicator (Nielsen #1). Phases, in the words the UI shows:
//   offline -> "Hors ligne"                  (central unreachable; work continues locally)
//   pending -> "N éléments en attente"       (online, changes queued, next run soon)
//   syncing -> "Synchronisation…"            (a run is in progress; see progress)
//   synced  -> "Synchronisé à HH:MM"         (nothing pending)
//   error   -> "Échec de la synchronisation" (last run failed for a reason other than offline; auto-retry at nextRetryAt)
//   reauth  -> "Reconnexion requise"         (Moodle token rejected, S11; local data kept)
// ---------------------------------------------------------------------------

export type SyncPhase = 'offline' | 'pending' | 'syncing' | 'synced' | 'error' | 'reauth';

export interface SyncStateDto {
  phase: SyncPhase;
  pendingCount: number;
  lastSyncedAt: string | null;
  /** Set when phase is error (plain-language, no stack traces). */
  lastError: string | null;
  nextRetryAt: string | null;
  progress: { done: number; total: number } | null;
  /** Conflicts resolved during the last run that the user must be told about (S12). */
  conflicts: { entity: string; label: string; message: string }[];
}

// ---------------------------------------------------------------------------
// Domain read/write DTOs used by the UI. Same routes on both tiers (desktop
// writes go to the local outbox; web writes go straight through central).
//   GET  /assignments?courseId=          -> AssignmentDto[]
//   GET  /assignments/:id                -> AssignmentDto
//   PUT  /assignments/:id/submission     SaveSubmissionRequest -> SubmissionDto
//   POST /assignments/:id/submission/files    multipart field "file" -> SubmissionDto (attach; saved with the next PUT)
//   DELETE /assignments/:id/submission/files/:fileId -> SubmissionDto
//   GET  /grades?courseId=               -> GradeDto[]
//   GET  /events?from=&to=               -> CalendarEventDto[]
//   POST /events  CalendarEventInput     -> CalendarEventDto   (personal events only)
//   PUT  /events/:id CalendarEventInput  -> CalendarEventDto
//   DELETE /events/:id
//   GET  /chat/conversations             -> ConversationDto[]
//   GET  /chat/conversations/:key/messages -> ChatMessageDto[]
//   POST /chat/messages SendChatMessageRequest -> ChatMessageDto
//   GET  /files?courseId=                -> MediaFileDto[]
//   POST /files/:id/download (desktop)   -> MediaFileDto  (stores it on the device)
//   DELETE /files/:id/download (desktop) -> MediaFileDto  (removes it from the device)
//   GET  /files/:id/content              -> the file bytes
//   GET  /sync/conflicts                 -> ConflictNoteDto[] (desktop, S12)
//   POST /sync/conflicts/:id/seen
// ---------------------------------------------------------------------------

/** Where a locally written item stands: drives "en attente" / "envoyé" badges. */
export type ItemSyncState = 'synced' | 'pending' | 'conflict';

export interface SubmissionFileDto {
  /** Local attachment id (desktop); null for a file only known from Moodle. */
  id: string | null;
  filename: string;
  fileSize: number;
  mimeType: string | null;
  /** true: attached on this device, not yet in Moodle. */
  pending: boolean;
}

export interface SubmissionDto {
  id: string;
  state: SubmissionState;
  submissionText: string | null;
  grade: number | null;
  feedback: string | null;
  sync: ItemSyncState;
  updatedAt: string;
  /** Attached files (desktop: local attachments; otherwise the files Moodle holds). */
  files: SubmissionFileDto[];
}

export interface AssignmentDto {
  id: string;
  serverId: number | null;
  courseId: string;
  courseTitle: string;
  name: string;
  intro: string | null;
  allowSubmissionsFromDate: string | null;
  dueDate: string | null;
  cutoffDate: string | null;
  requiresText: boolean;
  requiresFile: boolean;
  maxFiles: number;
  maxGrade: number;
  /** The course module (teacher authoring: GET /authoring/assignments/:moduleId, ADR-015). Absent when unknown. */
  moduleId?: string | null;
  /** The current user's own submission (students). */
  submission: SubmissionDto | null;
}

export interface SaveSubmissionRequest {
  submissionText: string;
  state: 'DRAFT' | 'SUBMITTED';
}

export interface GradeDto {
  id: string;
  courseId: string;
  courseTitle: string;
  itemName: string;
  itemType: string;
  grade: number | null;
  maxGrade: number | null;
  percentage: number | null;
  feedback: string | null;
}

/**
 * GET /grades/:courseId/overview (teacher): students × gradable items.
 * `total` = mean of the graded items, each normalised to /20; null if none graded.
 */
export interface GradebookOverviewDto {
  courseId: string;
  courseTitle: string;
  items: { id: string; name: string; max: number; assignmentId: string | null }[];
  students: { id: string; name: string; group: string | null; grades: Record<string, number | null>; total: number | null }[];
}

export interface CalendarEventDto {
  id: string;
  name: string;
  description: string | null;
  /** user | course | site | group | due | ... */
  eventType: string;
  timeStart: string;
  timeDuration: number;
  courseId: string | null;
  /** For an assignment due date: the assignment to open. */
  assignmentId: string | null;
  /** Only personal ('user') events can be edited/deleted. */
  editable: boolean;
  sync: ItemSyncState;
}

export interface CalendarEventInput {
  name: string;
  description?: string;
  timeStart: string;
  timeDuration: number;
}

export interface ChatMessageDto {
  id: string;
  conversationKey: string;
  senderMoodleUserId: number;
  recipientMoodleUserId: number;
  body: string;
  sentAt: string;
  /** pending = "en attente" (written offline), synced = "envoyé" (S9). */
  sync: ItemSyncState;
  /** 'text' when absent. 'call' = call log line, 'file' = shared file (ADR-010). `body` is always a readable fallback. */
  kind?: ChatMessageKind;
  call?: ChatCallInfo | null;
  file?: ChatFileInfo | null;
}

export interface ConversationDto {
  key: string;
  otherMoodleUserId: number;
  otherName: string;
  lastMessage: ChatMessageDto | null;
  /** Messages to the caller not opened yet (opening the conversation marks them read). */
  unreadCount: number;
}

/**
 * GET /chat/contacts: people the user can start a conversation with (from their
 * courses). Teachers first, then by name. `conversationKey` = dmConversationKey().
 */
export interface ChatContactDto {
  moodleUserId: number;
  name: string;
  isTeacher: boolean;
  /** Short names of the courses shared with the user, e.g. ["IHM", "GL"]. */
  courses: string[];
  conversationKey: string;
}

export interface SendChatMessageRequest {
  recipientMoodleUserId: number;
  body: string;
}

export interface MediaFileDto {
  id: string;
  filename: string;
  mimeType: string | null;
  fileSize: number | null;
  courseId: string | null;
  courseTitle: string | null;
  moduleName: string | null;
  /** Desktop: stored on this device (otherwise the "cloud" icon). Web: always false. */
  downloaded: boolean;
}

/**
 * Teacher grading (regression item from the previous prototype).
 *   GET /grading/queue?assignmentId=   (TEACHER)  -> GradingItemDto[]
 *   PUT /grading/:submissionId         (TEACHER)  GradeSubmissionRequest -> GradingItemDto
 * Works offline on the desktop (queued, pushed as 'submission_grade').
 */
export interface GradingItemDto {
  submissionId: string;
  assignmentId: string;
  assignmentName: string;
  courseTitle: string;
  maxGrade: number;
  studentMoodleUserId: number;
  studentName: string;
  state: SubmissionState;
  submissionText: string | null;
  grade: number | null;
  feedback: string | null;
  sync: ItemSyncState;
  /** When the student last changed the submission. */
  submittedAt: string | null;
  files: SubmissionFileDto[];
}

export interface GradeSubmissionRequest {
  grade: number;
  feedback?: string;
}

/**
 * Offline quizzes (ADR-006). Only quizzes with `allowOffline` can be taken offline;
 * preparing an attempt (start + download every page) needs the network once.
 *   GET  /quizzes?courseId=           -> QuizDto[]
 *   GET  /quizzes/:id                 -> QuizDto
 *   POST /quizzes/:id/attempts        -> QuizAttemptDto   (online: start or resume, download pages)
 *   PUT  /quiz-attempts/:id           SaveQuizAnswersRequest -> QuizAttemptDto (works offline on desktop)
 */
export interface QuizQuestionPageDto {
  page: number;
  slot: number;
  /** Question number as shown to the student ("1", "2"...). */
  number: string;
  type: string;
  /** Moodle-rendered question HTML (sanitize before display; inputs are named q<uniqueid>:<slot>_...). */
  html: string;
  maxMark: number;
}

export interface QuizAnswerDto {
  name: string;
  value: string;
}

export interface QuizAttemptDto {
  id: string;
  quizId: string;
  state: 'inprogress' | 'finished' | 'overdue' | 'abandoned' | string;
  pages: QuizQuestionPageDto[];
  answers: QuizAnswerDto[];
  /** The student asked to submit; it happens at the next sync. */
  finishRequested: boolean;
  /** Final grade on the quiz scale, once Moodle graded it. */
  grade: number | null;
  sync: ItemSyncState;
}

export interface QuizDto {
  id: string;
  courseId: string;
  courseTitle: string;
  name: string;
  intro: string | null;
  allowOffline: boolean;
  timeLimit: number;
  maxGrade: number;
  timeClose: string | null;
  /** The user's current or latest attempt made through the app. */
  attempt: QuizAttemptDto | null;
}

export interface SaveQuizAnswersRequest {
  answers: QuizAnswerDto[];
  finish: boolean;
}

export interface ConflictNoteDto {
  id: string;
  entity: string;
  label: string;
  message: string;
  createdAt: string;
}

/**
 * Realtime chat delivery (ADR-005). GET /chat/realtime-token -> RealtimeTokenDto.
 * The client joins its personal inbox room (receive-only) and gets each new
 * message as a data packet on topic CHAT_REALTIME_TOPIC (payload: ChatMessageDto).
 * Messages are always also delivered by normal sync; realtime is best-effort.
 */
export interface RealtimeTokenDto {
  enabled: boolean;
  /** LiveKit websocket URL (when enabled). */
  url?: string;
  token?: string;
  room?: string;
}

export const CHAT_REALTIME_TOPIC = 'mc.chat';

/** Conversation key for a direct message between two Moodle users (order-independent). */
export function dmConversationKey(a: number, b: number): string {
  return `dm:${Math.min(a, b)}:${Math.max(a, b)}`;
}

// ---------------------------------------------------------------------------
// Audio / video calls and files shared in a conversation (ADR-010). Online only.
//   POST /calls                StartCallRequest -> CallJoinDto   (caller joins the room at once)
//   GET  /calls/current        -> CurrentCallDto                  (my ringing or active call)
//   POST /calls/:id/accept     -> CallJoinDto                     (callee)
//   POST /calls/:id/decline    -> CallDto                         (callee, while ringing)
//   POST /calls/:id/hangup     -> CallDto                         (either party: cancel / end)
//   POST /chat/files           multipart "file" + "recipientMoodleUserId" -> ChatMessageDto (kind 'file')
//   GET  /chat/files/:id/content -> the bytes (parties of the conversation only)
// Signalling: the server sends CallEventDto packets on CALL_REALTIME_TOPIC to
// both parties' inbox rooms (the same receive-only rooms as chat delivery).
// ---------------------------------------------------------------------------

export type CallMedia = 'audio' | 'video';
export type CallStatus = 'ringing' | 'active' | 'ended';
/** completed = answered then hung up; missed = no answer / cancelled / busy. */
export type CallEndReason = 'completed' | 'missed' | 'cancelled' | 'declined' | 'busy';

export interface CallDto {
  id: string;
  media: CallMedia;
  status: CallStatus;
  conversationKey: string;
  callerMoodleUserId: number;
  callerName: string;
  calleeMoodleUserId: number;
  calleeName: string;
  createdAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  endReason: CallEndReason | null;
  /** When an unanswered call becomes "missed" (ISO). */
  ringUntil: string;
}

export interface StartCallRequest {
  calleeMoodleUserId: number;
  media: CallMedia;
}

/** What a party needs to join the call's LiveKit room. */
export interface CallJoinDto {
  call: CallDto;
  url: string;
  token: string;
  room: string;
}

export interface CurrentCallDto {
  call: CallDto | null;
}

export type CallEventType = 'ring' | 'accepted' | 'ended';
/** Payload of a CALL_REALTIME_TOPIC packet. */
export interface CallEventDto {
  type: CallEventType;
  call: CallDto;
}

export const CALL_REALTIME_TOPIC = 'mc.call';
export const CALL_RING_TIMEOUT_MS = 30_000;
/** Files shared in a conversation or a call. */
export const MAX_CHAT_FILE_BYTES = 25 * 1024 * 1024;

export type ChatMessageKind = 'text' | 'call' | 'file';

/** A call log line ("Appel vidéo manqué", "Appel audio · 4 min"). */
export interface ChatCallInfo {
  callId: string;
  media: CallMedia;
  outcome: 'completed' | 'missed' | 'declined';
  durationSec: number | null;
  callerMoodleUserId: number;
}

export interface ChatFileInfo {
  id: string;
  filename: string;
  mimeType: string | null;
  size: number;
}

/** Typed extras of a stored message (`meta` is JSON, or a JSON string on SQLite). */
export function chatMessageExtras(kind: string | null | undefined, meta: unknown): Pick<ChatMessageDto, 'kind' | 'call' | 'file'> {
  let m: unknown = meta;
  if (typeof m === 'string') {
    try {
      m = JSON.parse(m);
    } catch {
      m = null;
    }
  }
  const o = m && typeof m === 'object' ? (m as Record<string, unknown>) : null;
  if (kind === 'call' && o && typeof o.callId === 'string') {
    return {
      kind: 'call',
      call: {
        callId: o.callId,
        media: o.media === 'video' ? 'video' : 'audio',
        outcome: o.outcome === 'completed' || o.outcome === 'declined' ? o.outcome : 'missed',
        durationSec: typeof o.durationSec === 'number' ? o.durationSec : null,
        callerMoodleUserId: typeof o.callerMoodleUserId === 'number' ? o.callerMoodleUserId : 0,
      },
    };
  }
  if (kind === 'file' && o && typeof o.id === 'string' && typeof o.filename === 'string') {
    return {
      kind: 'file',
      file: { id: o.id, filename: o.filename, mimeType: typeof o.mimeType === 'string' ? o.mimeType : null, size: typeof o.size === 'number' ? o.size : 0 },
    };
  }
  return { kind: 'text' };
}

// ---------------------------------------------------------------------------
// Sync wire protocol (desktop <-> central). See docs/architecture/decisions.md ADR-004.
// Ids are UUIDs shared by both tiers. `version` is central's opaque row version.
// ---------------------------------------------------------------------------

/** Entities the central server sends down (pull). */
export type PullEntity =
  | 'course'
  | 'section'
  | 'module'
  | 'file'
  | 'participant'
  | 'assignment'
  | 'assignment_submission'
  | 'grade'
  | 'calendar_event'
  | 'chat_message'
  | 'quiz'
  | 'quiz_attempt';

/**
 * Entities a client may change offline and push up.
 * 'submission_grade' is a teacher grading a student's submission; its record
 * (and any conflict serverCopy) is an assignment_submission.
 */
export type PushEntity = 'assignment_submission' | 'calendar_event' | 'chat_message' | 'submission_grade' | 'quiz_attempt';

/** Which pulled entity a pushed entity's records belong to. */
export const PUSH_RECORD_ENTITY: Record<PushEntity, PullEntity> = {
  assignment_submission: 'assignment_submission',
  calendar_event: 'calendar_event',
  chat_message: 'chat_message',
  submission_grade: 'assignment_submission',
  quiz_attempt: 'quiz_attempt',
};

export interface SyncRecord {
  id: string;
  version: string;
  data: Record<string, unknown>;
}

/** How the central server's own view of Moodle stood when it answered. */
export type MoodleLinkState = 'ok' | 'unreachable' | 'reauth';

export interface SyncPullResponse {
  /** Central time when this pull started; the next cursor derives from it. */
  serverTime: string;
  /** Rows created/changed since the cursor (all rows on first sync). */
  changes: Partial<Record<PullEntity, SyncRecord[]>>;
  /**
   * The complete id set per server-owned entity: anything the client holds
   * that is not listed was deleted on the server (Moodle is the source of truth).
   */
  liveIds: Partial<Record<PullEntity, string[]>>;
  moodle: MoodleLinkState;
}

export interface SyncChange {
  entity: PushEntity;
  id: string;
  op: 'upsert' | 'delete';
  /** The version the client last saw (null: created on the client, never synced). */
  baseVersion: string | null;
  data: Record<string, unknown> | null;
}

export interface SyncPushRequest {
  changes: SyncChange[];
}

export type SyncPushStatus =
  /** Accepted (and forwarded to Moodle where applicable). */
  | 'applied'
  /** Both sides changed; the server's copy won (server-owned entity). Client must adopt serverCopy. */
  | 'conflict'
  /** Invalid or not allowed; will never succeed as is. Client drops it from the outbox and tells the user. */
  | 'rejected'
  /** Temporary failure (e.g. Moodle unreachable); keep it queued and retry later. */
  | 'retry';

export interface SyncPushResult {
  entity: PushEntity;
  id: string;
  status: SyncPushStatus;
  version?: string;
  serverId?: number | null;
  serverCopy?: SyncRecord | null;
  message?: string;
}

export interface SyncPushResponse {
  results: SyncPushResult[];
  moodle: MoodleLinkState;
}

// ---------------------------------------------------------------------------
// Administration (M2, S8) — central/web only. ADMIN supervises, SUPERADMIN acts.
//   GET   /admin/overview                 (ADMIN)      -> AdminOverviewDto
//   GET   /admin/users                    (ADMIN)      -> AdminUserDto[]
//   PATCH /admin/users/:id/role           (SUPERADMIN) SetRoleRequest -> AdminUserDto
//   POST  /admin/moodle-users             (SUPERADMIN) CreateMoodleUserRequest -> CreateMoodleUserResponse
//   GET   /admin/courses                  (ADMIN)      -> AdminCourseDto[]   (needs the server token)
//   GET   /admin/audit                    (ADMIN)      -> AuditEntryDto[]
//   GET   /admin/devices                  (ADMIN)      -> AdminDeviceDto[]
//   DELETE /admin/devices/:id             (SUPERADMIN)
//   GET   /admin/config                   (ADMIN)      -> ServerConfigDto
//   PATCH /admin/config                   (SUPERADMIN) UpdateServerConfigRequest -> ServerConfigDto
//   PUT   /admin/config/server-token      (SUPERADMIN) SetServerTokenRequest -> ServerConfigDto
//   GET   /config/public                  (public)     -> PublicConfigDto
// ---------------------------------------------------------------------------

export interface AdminUserDto {
  id: string;
  moodleUserId: number;
  username: string;
  name: string;
  /** Effective role (override if set, else detected). */
  role: UserRole;
  detectedRole: UserRole;
  roleOverridden: boolean;
  lastLoginAt: string | null;
  moodleTokenExpired: boolean;
  devices: number;
}

export interface SetRoleRequest {
  /** null clears the override (back to the role detected from Moodle). */
  role: UserRole | null;
}

export interface CreateMoodleUserRequest {
  username: string;
  password: string;
  firstname: string;
  lastname: string;
  email: string;
  /** App role to give the new account (e.g. TEACHER). */
  role: UserRole;
  /** Moodle course ids to enrol the account in, with the matching Moodle role (teacher -> editingteacher). */
  enrolInMoodleCourseIds?: number[];
}

export interface CreateMoodleUserResponse {
  user: AdminUserDto;
  /** Set when the account was created but a follow-up step (e.g. course enrolment) failed. */
  warning: string | null;
}

export interface AdminCourseDto {
  moodleId: number;
  fullname: string;
  shortname: string;
  categoryId: number | null;
  visible: boolean;
  startDate: string | null;
  /** Names of the course's teachers (editing and non-editing). */
  teachers?: string[];
  /** Number of enrolled students. */
  studentCount?: number;
}

// Courses & enrolments (Superadmin): create a course, assign its teachers,
// enrol students. Moodle core web services, through the server token.
//   GET    /admin/course-categories                      (ADMIN)      -> AdminCategoryDto[]
//   POST   /admin/courses                                (SUPERADMIN) CreateCourseRequest -> CreateCourseResponse
//   GET    /admin/courses/:moodleId/members              (ADMIN)      -> CourseMemberDto[]
//   POST   /admin/courses/:moodleId/members              (SUPERADMIN) EnrolMembersRequest -> CourseMemberDto[]
//   DELETE /admin/courses/:moodleId/members/:moodleUserId (SUPERADMIN)
//   GET    /admin/moodle-users?q=                        (ADMIN)      -> MoodlePersonDto[]  (search, ≥ 2 chars)

export interface AdminCategoryDto {
  id: number;
  name: string;
}

/** Role inside one course. TEACHER = Moodle "editingteacher". */
export type CourseMemberRole = 'TEACHER' | 'STUDENT';

export interface CourseMemberDto {
  moodleUserId: number;
  name: string;
  email: string | null;
  role: CourseMemberRole;
}

export interface MoodlePersonDto {
  moodleUserId: number;
  name: string;
  username: string;
  email: string | null;
}

export interface CreateCourseRequest {
  fullname: string;
  shortname: string;
  categoryId: number;
  /** ISO date; defaults to today. */
  startDate?: string;
  /** Moodle user ids to enrol as teachers right away. */
  teacherMoodleUserIds?: number[];
}

export interface CreateCourseResponse {
  course: AdminCourseDto;
  /** Set when the course exists but assigning its teachers failed. */
  warning: string | null;
}

export interface EnrolMembersRequest {
  moodleUserIds: number[];
  role: CourseMemberRole;
}

export interface AuditEntryDto {
  id: string;
  actor: string | null;
  action: string;
  target: string | null;
  createdAt: string;
}

export interface AdminDeviceDto {
  id: string;
  name: string;
  username: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AdminOverviewDto {
  usersByRole: Record<UserRole, number>;
  devices: number;
  syncsLast24h: number;
  serverTokenSet: boolean;
  /** Teacher applications waiting for a decision (ADR-013). SUPERADMIN only; null for ADMIN. */
  pendingTeacherApplications?: number | null;
}

export interface ServerConfigDto {
  autoSyncIntervalSec: number;
  announcement: string | null;
  serverTokenSet: boolean;
  serverTokenUsername: string | null;
  serverTokenSetAt: string | null;
  /** ADR-013: students may create their own account. */
  studentSignupOpen?: boolean;
  /** ADR-013: teachers may apply for an account. */
  teacherApplicationsOpen?: boolean;
}

export interface UpdateServerConfigRequest {
  autoSyncIntervalSec?: number;
  announcement?: string | null;
  studentSignupOpen?: boolean;
  teacherApplicationsOpen?: boolean;
}

export interface SetServerTokenRequest {
  token: string;
}

export interface PublicConfigDto {
  announcement: string | null;
  autoSyncIntervalSec: number;
  /** ADR-013: which sign-up forms the login page offers (absent on older servers = none). */
  registration?: import('./registration.ts').RegistrationOpenDto;
}

// ---------------------------------------------------------------------------
// Device sessions (desktop <-> central)
// ---------------------------------------------------------------------------

export interface DeviceRegisterRequest {
  /** Human-readable, e.g. the machine name; shown to the user/admin. */
  name: string;
}

export interface DeviceRegisterResponse {
  deviceId: string;
  /** Long-lived secret; store it encrypted (OS keystore). Shown only once. */
  deviceToken: string;
}

export interface DeviceTokenExchangeRequest {
  deviceToken: string;
}

export const API_PREFIX = 'api/v1' as const;

// Teacher authoring (ADR-011).
export * from './authoring.ts';

// Self-registration and enrolment requests (ADR-013).
export * from './registration.ts';
