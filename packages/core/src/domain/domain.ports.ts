import type {
  AssignmentDto,
  AuthUser,
  CalendarEventDto,
  CalendarEventInput,
  ChatContactDto,
  ChatMessageDto,
  ConversationDto,
  GradeDto,
  GradebookOverviewDto,
  GradeSubmissionRequest,
  GradingItemDto,
  MediaFileDto,
  QuizAttemptDto,
  QuizDto,
  SaveQuizAnswersRequest,
  SaveSubmissionRequest,
  SendChatMessageRequest,
  SubmissionDto,
} from '@mc/types';

/**
 * Repository ports for the shared domain controllers. Each tier implements
 * them: the desktop writes locally + queues in the sync outbox (works
 * offline); the central server applies immediately and forwards to Moodle.
 * Returning null from a single-item read means "not found / not yours" (404).
 */
export interface AssignmentsPort {
  list(user: AuthUser, courseId?: string): Promise<AssignmentDto[]>;
  get(user: AuthUser, id: string): Promise<AssignmentDto | null>;
  saveSubmission(user: AuthUser, assignmentId: string, req: SaveSubmissionRequest): Promise<SubmissionDto | null>;
  /** Attach a file to the user's submission; it reaches Moodle with the next save/sync. */
  attachFile(user: AuthUser, assignmentId: string, file: UploadedFileData): Promise<SubmissionDto | null>;
  removeFile(user: AuthUser, assignmentId: string, fileId: string): Promise<SubmissionDto | null>;
}

export interface UploadedFileData {
  filename: string;
  mimeType: string | null;
  data: Buffer;
}

/** Same cap as Moodle's default assignment limit. */
export const MAX_SUBMISSION_FILE_BYTES = 50 * 1024 * 1024;

export interface GradesPort {
  list(user: AuthUser, courseId?: string): Promise<GradeDto[]>;
  /** Teacher gradebook for one of the caller's courses; null if not theirs. */
  overview(user: AuthUser, courseId: string): Promise<GradebookOverviewDto | null>;
}

export interface EventsPort {
  list(user: AuthUser, range: { from?: Date; to?: Date }): Promise<CalendarEventDto[]>;
  create(user: AuthUser, input: CalendarEventInput): Promise<CalendarEventDto>;
  /** null: not found / not yours; throws ForbiddenException for read-only (non-personal) events. */
  update(user: AuthUser, id: string, input: CalendarEventInput): Promise<CalendarEventDto | null>;
  remove(user: AuthUser, id: string): Promise<boolean>;
}

export interface ChatPort {
  conversations(user: AuthUser): Promise<ConversationDto[]>;
  messages(user: AuthUser, conversationKey: string): Promise<ChatMessageDto[]>;
  send(user: AuthUser, req: SendChatMessageRequest): Promise<ChatMessageDto>;
  /** People from the user's courses, to start a new conversation. */
  contacts(user: AuthUser): Promise<ChatContactDto[]>;
}

export interface FilesPort {
  list(user: AuthUser, courseId?: string): Promise<MediaFileDto[]>;
  /** Desktop: fetch and keep on the device. Central: not supported (returns null). */
  download(user: AuthUser, id: string): Promise<MediaFileDto | null>;
  /** Desktop: free the space; the file stays available online. Central: not supported (null). */
  removeDownload(user: AuthUser, id: string): Promise<MediaFileDto | null>;
  /** File bytes for viewing/saving, or null if unavailable (e.g. offline and not downloaded). */
  content(user: AuthUser, id: string): Promise<{ filename: string; mimeType: string | null; data: Buffer } | null>;
}

/** Teacher grading of students' submissions. */
export interface GradingPort {
  queue(user: AuthUser, assignmentId?: string): Promise<GradingItemDto[]>;
  grade(user: AuthUser, submissionId: string, req: GradeSubmissionRequest): Promise<GradingItemDto | null>;
}

/** Offline-capable quizzes (ADR-006). */
export interface QuizzesPort {
  list(user: AuthUser, courseId?: string): Promise<QuizDto[]>;
  get(user: AuthUser, id: string): Promise<QuizDto | null>;
  /** Online: start/resume the attempt and download its pages. */
  prepare(user: AuthUser, quizId: string): Promise<QuizAttemptDto | null>;
  saveAnswers(user: AuthUser, attemptId: string, req: SaveQuizAnswersRequest): Promise<QuizAttemptDto | null>;
}

export const QUIZZES_PORT = Symbol('MC_QUIZZES_PORT');
export const GRADING_PORT = Symbol('MC_GRADING_PORT');
export const ASSIGNMENTS_PORT = Symbol('MC_ASSIGNMENTS_PORT');
export const GRADES_PORT = Symbol('MC_GRADES_PORT');
export const EVENTS_PORT = Symbol('MC_EVENTS_PORT');
export const CHAT_PORT = Symbol('MC_CHAT_PORT');
export const FILES_PORT = Symbol('MC_FILES_PORT');
