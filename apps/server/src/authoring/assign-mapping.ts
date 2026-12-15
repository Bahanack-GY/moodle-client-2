import type { MoodleAssignDefinition } from '@mc/moodle';
import { htmlToPlain, plainToHtml, type AssignmentDraftDto, type AssignmentEditorDto } from '@mc/types';

/**
 * Untrusted JSON -> a well-typed assignment draft (ADR-015). Unknown fields are
 * dropped; wrong types become values that validation then reports. Never throws.
 */
export function readAssignmentDraft(body: unknown): AssignmentDraftDto & { sectionId?: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  // Missing -> the default; anything but a number -> NaN (validation reports it).
  const num = (v: unknown, dflt: number) => (v === undefined || v === null ? dflt : typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  const date = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return {
    ...(typeof b.sectionId === 'string' ? { sectionId: b.sectionId } : {}),
    name: str(b.name, 300).trim(),
    // One over the limit, so validation reports it instead of cutting the text.
    intro: str(b.intro, 20_001),
    allowSubmissionsFromDate: date(b.allowSubmissionsFromDate),
    dueDate: date(b.dueDate),
    cutoffDate: date(b.cutoffDate),
    gradingDueDate: date(b.gradingDueDate),
    maxGrade: num(b.maxGrade, 20),
    onlineText: b.onlineText !== false,
    fileSubmissions: b.fileSubmissions === true,
    maxFiles: num(b.maxFiles, 1),
    maxFileBytes: num(b.maxFileBytes, 0),
    visible: b.visible !== false,
  };
}

const unix = (iso: string | null) => (iso ? Math.floor(Date.parse(iso) / 1000) : 0);
const iso = (s: number) => (s > 0 ? new Date(s * 1000).toISOString() : null);

/**
 * A validated draft -> what local_mcauthoring_save_assign takes. `keepIntroHtml`:
 * the current instructions, kept as they are (formatting, images) when the
 * teacher didn't change their text.
 */
export function toMoodleAssign(d: AssignmentDraftDto, keepIntroHtml?: string): MoodleAssignDefinition {
  const intro = keepIntroHtml !== undefined && htmlToPlain(keepIntroHtml) === d.intro.trim() ? keepIntroHtml : plainToHtml(d.intro);
  return {
    name: d.name.trim(),
    intro,
    visible: d.visible,
    allowsubmissionsfromdate: unix(d.allowSubmissionsFromDate),
    duedate: unix(d.dueDate),
    cutoffdate: unix(d.cutoffDate),
    gradingduedate: unix(d.gradingDueDate),
    grade: d.maxGrade,
    onlinetext: d.onlineText,
    file: d.fileSubmissions,
    maxfiles: Math.max(1, Math.round(d.maxFiles) || 1),
    maxbytes: Math.max(0, Math.round(d.maxFileBytes) || 0),
  };
}

/** What local_mcauthoring_get_assign returned -> the editor's model. */
export function fromMoodleAssign(
  m: MoodleAssignDefinition & { hassubmissions: boolean },
  moduleId: string,
  assignmentId: string | null,
): AssignmentEditorDto {
  return {
    moduleId,
    assignmentId,
    name: m.name,
    intro: htmlToPlain(m.intro),
    allowSubmissionsFromDate: iso(m.allowsubmissionsfromdate),
    dueDate: iso(m.duedate),
    cutoffDate: iso(m.cutoffdate),
    gradingDueDate: iso(m.gradingduedate),
    // A scale or "no grade" (made in Moodle) shows as the default points.
    maxGrade: m.grade > 0 ? m.grade : 20,
    onlineText: m.onlinetext,
    fileSubmissions: m.file,
    maxFiles: m.maxfiles > 0 ? m.maxfiles : 1,
    maxFileBytes: m.maxbytes,
    visible: m.visible,
    hasSubmissions: m.hassubmissions,
  };
}
