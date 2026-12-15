/**
 * Pure helpers that turn @mc/types DTOs into what the screens show.
 */
import { SubmissionState, type AssignmentDto, type CalendarEventDto, type GradeDto, type GradingItemDto, type MediaFileDto } from '@mc/types';
import type { SubmissionStatus } from '../api/types.ts';

/** Spec §5.6 status chip for an assignment, from the user's own submission. */
export function assignmentStatus(a: Pick<AssignmentDto, 'submission' | 'dueDate'>, now: Date = new Date()): SubmissionStatus {
  const s = a.submission;
  const pastDue = !!a.dueDate && new Date(a.dueDate).getTime() < now.getTime();
  if (!s) return pastDue ? 'overdue' : 'notSubmitted';
  if (s.sync === 'conflict') return 'failed';
  if (s.state === SubmissionState.GRADED || s.grade != null) return 'graded';
  if (s.state === SubmissionState.SUBMITTED) return s.sync === 'pending' ? 'queued' : 'submitted';
  // DRAFT
  if (pastDue) return 'overdue';
  return 'draft';
}

/** Open = the student still has something to do. */
export function isOpenStatus(s: SubmissionStatus): boolean {
  return s === 'notSubmitted' || s === 'draft' || s === 'overdue' || s === 'failed';
}

/** Teacher view of one submission (GradingItemDto) as a §5.6 chip status. */
export function gradingStatus(g: Pick<GradingItemDto, 'state' | 'grade' | 'sync' | 'submissionText'>): SubmissionStatus {
  if (g.sync === 'conflict') return 'failed';
  if (g.grade != null || g.state === SubmissionState.GRADED) return g.sync === 'pending' ? 'queued' : 'graded';
  if (g.state === SubmissionState.SUBMITTED) return 'submitted';
  return 'notSubmitted';
}

export function teacherCounts(items: GradingItemDto[]) {
  const map = new Map<string, { toGrade: number; graded: number; notSubmitted: number; total: number }>();
  for (const g of items) {
    const c = map.get(g.assignmentId) ?? { toGrade: 0, graded: 0, notSubmitted: 0, total: 0 };
    const s = gradingStatus(g);
    c.total += 1;
    if (s === 'graded' || s === 'queued') c.graded += 1;
    else if (s === 'submitted') c.toGrade += 1;
    else c.notSubmitted += 1;
    map.set(g.assignmentId, c);
  }
  return map;
}

export type EventKind = 'due' | 'course' | 'personal';
export function eventKind(e: Pick<CalendarEventDto, 'eventType'>): EventKind {
  if (e.eventType === 'due') return 'due';
  if (e.eventType === 'user') return 'personal';
  return 'course';
}

export function eventEnd(e: Pick<CalendarEventDto, 'timeStart' | 'timeDuration'>): Date {
  return new Date(new Date(e.timeStart).getTime() + e.timeDuration * 1000);
}

// ---------------------------------------------------------------------------
// Grades: GradeDto rows are flat. itemType 'category' = heading, 'course' = total.
// ---------------------------------------------------------------------------
export interface CourseGrades {
  courseId: string;
  courseTitle: string;
  rows: GradeDto[];
  items: GradeDto[];
  total: GradeDto | null;
  /** Out of 20 (from the course total, else the mean of graded items). */
  average: number | null;
  gradedCount: number;
  totalCount: number;
}

export function isGradeCategory(g: GradeDto) {
  return g.itemType === 'category';
}
export function isGradeTotal(g: GradeDto) {
  return g.itemType === 'course';
}

export function groupGrades(rows: GradeDto[]): CourseGrades[] {
  const map = new Map<string, CourseGrades>();
  for (const g of rows) {
    let c = map.get(g.courseId);
    if (!c) {
      c = { courseId: g.courseId, courseTitle: g.courseTitle, rows: [], items: [], total: null, average: null, gradedCount: 0, totalCount: 0 };
      map.set(g.courseId, c);
    }
    c.rows.push(g);
    if (isGradeTotal(g)) c.total = g;
    else if (!isGradeCategory(g)) c.items.push(g);
  }
  for (const c of map.values()) {
    c.totalCount = c.items.length;
    const graded = c.items.filter((i) => i.grade != null && i.maxGrade);
    c.gradedCount = graded.length;
    if (c.total?.grade != null && c.total.maxGrade) c.average = (c.total.grade / c.total.maxGrade) * 20;
    else if (graded.length) c.average = graded.reduce((s, i) => s + (i.grade! / i.maxGrade!) * 20, 0) / graded.length;
  }
  return [...map.values()];
}

/** Mean of course averages /20. */
export function overallAverage(courses: CourseGrades[]): number | null {
  const vals = courses.map((c) => c.average).filter((v): v is number => v != null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------
export type MediaKind = 'document' | 'image' | 'video' | 'audio';
export function mediaKind(mime: string | null | undefined): MediaKind {
  const m = mime ?? '';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  return 'document';
}

export type CourseOfflineState = 'downloaded' | 'partial' | 'none';
export interface CourseOffline {
  state: CourseOfflineState;
  files: number;
  totalFiles: number;
  bytes: number;
}

/** Device availability of each course, from GET /files (desktop). */
export function offlineByCourse(files: MediaFileDto[]): Map<string, CourseOffline> {
  const map = new Map<string, CourseOffline>();
  for (const f of files) {
    if (!f.courseId) continue;
    const c = map.get(f.courseId) ?? { state: 'none' as CourseOfflineState, files: 0, totalFiles: 0, bytes: 0 };
    c.totalFiles += 1;
    if (f.downloaded) {
      c.files += 1;
      c.bytes += f.fileSize ?? 0;
    }
    map.set(f.courseId, c);
  }
  for (const c of map.values()) c.state = c.files === 0 ? 'none' : c.files === c.totalFiles ? 'downloaded' : 'partial';
  return map;
}
