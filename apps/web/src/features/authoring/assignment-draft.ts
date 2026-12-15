/**
 * Assignment editor helpers (pure, unit-tested). ADR-015.
 */
import { ASSIGNMENT_FILE_SIZES, type AssignmentDraftDto, type AssignmentEditorDto, type AssignmentIssue } from '@mc/types';

/**
 * A new assignment: open now (on the hour), due a week later at 23:59, out of
 * 20, online text, visible. The teacher usually only changes the title, the
 * instructions and the due date.
 */
export function newAssignmentDraft(now = new Date()): AssignmentDraftDto {
  const open = new Date(now);
  open.setMinutes(0, 0, 0);
  const due = new Date(open);
  due.setDate(due.getDate() + 7);
  due.setHours(23, 59, 0, 0);
  return {
    name: '',
    intro: '',
    allowSubmissionsFromDate: open.toISOString(),
    dueDate: due.toISOString(),
    cutoffDate: null,
    gradingDueDate: null,
    maxGrade: 20,
    onlineText: true,
    fileSubmissions: false,
    maxFiles: 1,
    maxFileBytes: 0,
    visible: true,
  };
}

/** The editor's model -> what the API takes (drops the read-only fields). */
export function draftFromEditor(e: AssignmentEditorDto): AssignmentDraftDto {
  const { moduleId: _m, assignmentId: _a, hasSubmissions: _h, ...draft } = e;
  return draft;
}

/** The per-file size choices, keeping a value set in Moodle that isn't one of ours. */
export function fileSizeOptions(current: number): number[] {
  return ASSIGNMENT_FILE_SIZES.includes(current) ? [...ASSIGNMENT_FILE_SIZES] : [...ASSIGNMENT_FILE_SIZES, current].sort((a, b) => a - b);
}

/** The form control each problem belongs to (focus on the first one after a failed save). */
export const ISSUE_FIELD: Record<AssignmentIssue, string> = {
  name: 'assign-name',
  intro: 'assign-intro',
  dueDate: 'assign-due',
  dates: 'assign-due',
  cutoffDate: 'assign-cutoff',
  gradingDueDate: 'assign-grading-due',
  maxGrade: 'assign-grade',
  submissionTypes: 'assign-onlinetext',
  maxFiles: 'assign-maxfiles',
  maxFileBytes: 'assign-maxbytes',
};
