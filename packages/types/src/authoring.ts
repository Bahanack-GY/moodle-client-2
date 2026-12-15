/**
 * Teacher authoring (ADR-011): add course content and quizzes. ONLINE ONLY —
 * the central server calls Moodle through the local_mcauthoring plugin (the
 * desktop's local backend relays these routes to central).
 *
 *   GET    /authoring/status                       -> AuthoringStatusDto
 *   POST   /authoring/courses/:courseId/sections    CreateSectionRequest -> AuthoringResultDto
 *   PATCH  /authoring/sections/:sectionId           RenameRequest -> AuthoringResultDto
 *   DELETE /authoring/sections/:sectionId           (not the general section) -> AuthoringResultDto
 *   POST   /authoring/courses/:courseId/contents    CreateContentRequest -> AuthoringResultDto   (page / link / text)
 *   POST   /authoring/courses/:courseId/files       multipart: sectionId + "files" (1..10) -> AuthoringResultDto (one resource per file)
 *   PATCH  /authoring/modules/:moduleId             UpdateModuleRequest -> AuthoringResultDto   (rename, show / hide)
 *   DELETE /authoring/modules/:moduleId             -> AuthoringResultDto
 *   POST   /authoring/courses/:courseId/quizzes     CreateQuizRequest -> AuthoringResultDto
 *   GET    /authoring/quizzes/:moduleId             -> QuizEditorDto
 *   PUT    /authoring/quizzes/:moduleId             QuizDraftDto -> AuthoringResultDto
 *
 * TEACHER / ADMIN only, and only in courses where the caller teaches (403 otherwise).
 * Everything here is framework-free so the server and the web UI validate alike.
 */

export type AuthoringContentType = 'page' | 'url' | 'label';

export interface AuthoringStatusDto {
  /** false: the school's Moodle doesn't have the local_mcauthoring plugin. */
  available: boolean;
}

export interface CreateSectionRequest {
  name: string;
}

export interface RenameRequest {
  name: string;
}

export interface CreateContentRequest {
  sectionId: string;
  type: AuthoringContentType;
  /** Title (page, link). Ignored for a text label. */
  name?: string;
  /** Plain text (page body, label text); paragraphs are kept. */
  content?: string;
  /** Link target (url). */
  url?: string;
  visible?: boolean;
}

export interface UpdateModuleRequest {
  name?: string;
  visible?: boolean;
}

export interface AuthoringResultDto {
  courseId: string;
  /** The Moodle id of what was created or changed (cmid / section id). */
  moodleId: number;
}

export type QuizQuestionType = 'multichoice' | 'truefalse' | 'shortanswer' | 'numerical';
export const QUIZ_QUESTION_TYPES: readonly QuizQuestionType[] = ['multichoice', 'truefalse', 'shortanswer', 'numerical'];

export interface QuizAnswerDraft {
  text: string;
  /** multichoice: a right choice. shortanswer / numerical: ignored (every answer listed is accepted). */
  correct: boolean;
  /** numerical: accepted error (±). */
  tolerance?: number;
}

export interface QuizQuestionDraft {
  type: QuizQuestionType;
  /** Plain text. */
  text: string;
  /** Points for this question. */
  mark: number;
  /** multichoice: one right answer (radio) or several (checkboxes). */
  single?: boolean;
  /** truefalse: "Vrai" is the right answer. */
  trueIsCorrect?: boolean;
  /** multichoice: the choices; shortanswer: accepted answers; numerical: [the value]. */
  answers: QuizAnswerDraft[];
}

export interface QuizDraftDto {
  name: string;
  /** Plain text. */
  intro: string;
  timeOpen: string | null;
  timeClose: string | null;
  /** Minutes; 0 = no limit (only those quizzes can be taken offline on the desktop). */
  timeLimitMin: number;
  /** 0 = unlimited. */
  attempts: number;
  maxGrade: number;
  visible: boolean;
  questions: QuizQuestionDraft[];
}

export interface CreateQuizRequest extends QuizDraftDto {
  sectionId: string;
}

export interface QuizEditorDto extends QuizDraftDto {
  moduleId: string;
  /** Students have attempted it: Moodle no longer lets its questions change (settings still can). */
  locked: boolean;
  /** Questions of other types (made in Moodle): kept as they are, not shown here. */
  unsupported: number;
}

export const QUIZ_LIMITS = { maxQuestions: 100, maxAnswers: 10, maxText: 5000, maxName: 255 } as const;

// ---------------------------------------------------------------------------
// Validation (shared by the server and the UI). Problems are stable codes the
// UI translates; the server sends them in VALIDATION_FAILED details.
// ---------------------------------------------------------------------------

export type QuizIssue = 'name' | 'questions' | 'dates' | 'timeLimit' | 'attempts' | 'maxGrade';
export type QuestionIssue = 'type' | 'text' | 'mark' | 'choices' | 'emptyChoice' | 'correct' | 'oneCorrect' | 'answer' | 'number' | 'tolerance';

/** "3,14" or "3.14" -> 3.14; anything else -> NaN. */
export function parseDecimal(v: string): number {
  const s = v.trim().replace(',', '.');
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN;
}

export function questionIssues(q: QuizQuestionDraft): QuestionIssue[] {
  const out: QuestionIssue[] = [];
  if (!QUIZ_QUESTION_TYPES.includes(q.type)) return ['type'];
  if (!q.text?.trim()) out.push('text');
  if (!Number.isFinite(q.mark) || q.mark <= 0 || q.mark > 100) out.push('mark');
  const answers = q.answers ?? [];
  switch (q.type) {
    case 'multichoice': {
      const filled = answers.filter((a) => a.text.trim());
      if (filled.length < 2) out.push('choices');
      else if (filled.length !== answers.length) out.push('emptyChoice');
      const right = filled.filter((a) => a.correct).length;
      if (right === 0) out.push('correct');
      else if (q.single !== false && right > 1) out.push('oneCorrect');
      break;
    }
    case 'shortanswer':
      if (!answers.some((a) => a.text.trim())) out.push('answer');
      break;
    case 'numerical': {
      const a = answers[0];
      if (!a || Number.isNaN(parseDecimal(a.text))) out.push('number');
      if (a && (a.tolerance ?? 0) < 0) out.push('tolerance');
      break;
    }
    case 'truefalse':
      break;
  }
  return out;
}

export function quizIssues(d: QuizDraftDto): QuizIssue[] {
  const out: QuizIssue[] = [];
  if (!d.name?.trim() || d.name.length > QUIZ_LIMITS.maxName) out.push('name');
  if (!d.questions?.length || d.questions.length > QUIZ_LIMITS.maxQuestions) out.push('questions');
  const open = d.timeOpen ? Date.parse(d.timeOpen) : null;
  const close = d.timeClose ? Date.parse(d.timeClose) : null;
  if ((open !== null && Number.isNaN(open)) || (close !== null && Number.isNaN(close)) || (open !== null && close !== null && close <= open)) out.push('dates');
  if (!Number.isInteger(d.timeLimitMin) || d.timeLimitMin < 0 || d.timeLimitMin > 24 * 60) out.push('timeLimit');
  if (!Number.isInteger(d.attempts) || d.attempts < 0 || d.attempts > 100) out.push('attempts');
  if (!Number.isFinite(d.maxGrade) || d.maxGrade <= 0 || d.maxGrade > 1000) out.push('maxGrade');
  return out;
}

/** Every problem of a draft, as "name" / "question 2: correct" strings (server details). */
export function quizDraftProblems(d: QuizDraftDto): string[] {
  return [
    ...quizIssues(d),
    ...(d.questions ?? []).flatMap((q, i) => questionIssues(q).map((p) => `question ${i + 1}: ${p}`)),
  ];
}

/**
 * Moodle grade fractions per answer.
 *  - one right answer: 1 for it, 0 for the others;
 *  - several: each right one 1/k, each wrong one -1/k (Moodle never goes below 0),
 *    so ticking everything isn't a free full mark.
 *  - shortanswer / numerical: every answer listed is fully right.
 */
export function answerFractions(q: QuizQuestionDraft): number[] {
  const answers = q.answers ?? [];
  if (q.type === 'multichoice') {
    const k = answers.filter((a) => a.correct).length;
    if (q.single !== false) return answers.map((a) => (a.correct ? 1 : 0));
    return answers.map((a) => (k === 0 ? 0 : round7((a.correct ? 1 : -1) / k)));
  }
  return answers.map(() => 1);
}

function round7(n: number): number {
  return Math.round(n * 1e7) / 1e7;
}

// ---------------------------------------------------------------------------
// Plain text <-> Moodle HTML
// ---------------------------------------------------------------------------

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Paragraphs (blank lines) -> <p>, single line breaks -> <br>. Empty -> ''. */
export function plainToHtml(text: string): string {
  const paras = text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return paras.map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
}

/** Moodle HTML -> plain text (paragraphs kept). No DOM needed. */
export function htmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li)>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
