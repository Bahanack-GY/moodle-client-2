/**
 * UI-side types. The domain contracts come from @mc/types (AssignmentDto,
 * SubmissionDto, GradeDto, CalendarEventDto, ChatMessageDto, ConversationDto,
 * MediaFileDto, ConflictNoteDto, CourseDto, SyncStateDto, ...). This file only
 * holds:
 *  1. OPTIONAL presentational extras a backend may add (the UI hides what's
 *     missing — the real backends don't send them today);
 *  2. UI-only derived types (SubmissionStatus).
 */
import type {
  AssignmentDto,
  CalendarEventDto,
  ConversationDto,
  CourseDetailDto,
  CourseDto,
} from '@mc/types';

// ---------------------------------------------------------------------------
// 1. Optional extras
// ---------------------------------------------------------------------------
export interface CourseExtras {
  /** 0–100, Moodle completion. Not in CourseDto. */
  progress?: number | null;
  /** "Semaine 6 · Évaluation heuristique" for the dashboard hero. */
  currentSection?: string | null;
}
export type CourseListItem = CourseDto & CourseExtras;
export type CourseDetail = CourseDetailDto & CourseExtras;

export interface FileRefDto {
  id: string;
  filename: string;
  mimeType: string | null;
  fileSize: number | null;
}

export interface AssignmentExtras {
  /** "INF 341" — the UI falls back to courseTitle. */
  courseShortName?: string;
  /** Files attached to the instructions. */
  attachments?: FileRefDto[];
  /** ".pdf, .docx" limits for the drop zone. */
  acceptedFileTypes?: string[];
  maxFileBytes?: number;
  /** Teacher view: computed client-side from GET /grading/queue (see useAssignments). */
  counts?: { toGrade: number; graded: number; notSubmitted: number; total: number } | null;
}
export type AssignmentView = AssignmentDto & AssignmentExtras;

export interface CalendarEventExtras {
  courseShortName?: string | null;
}
export type CalendarEventView = CalendarEventDto & CalendarEventExtras;

export interface ConversationExtras {
  unreadCount?: number;
}
export type ConversationView = ConversationDto & ConversationExtras;

// ---------------------------------------------------------------------------
// 2. Mock-only contracts (not in @mc/types yet)
// ---------------------------------------------------------------------------

/** UI status of an assignment (spec §5.6 chips), derived from AssignmentDto. */
export type SubmissionStatus =
  | 'notSubmitted' // Non remis
  | 'draft' // Brouillon enregistré
  | 'queued' // En attente d'envoi
  | 'submitted' // Remis
  | 'graded' // Noté
  | 'overdue' // En retard
  | 'failed'; // Échec de l'envoi

