/**
 * Quiz editor state helpers (pure, unit-tested). The editor keeps a stable
 * key per question (list rendering, selection) that never reaches the API.
 */
import {
  questionIssues,
  quizIssues,
  type QuestionIssue,
  type QuizDraftDto,
  type QuizIssue,
  type QuizQuestionDraft,
  type QuizQuestionType,
} from '@mc/types';

export interface EditorQuestion extends QuizQuestionDraft {
  key: string;
}

export interface EditorDraft extends Omit<QuizDraftDto, 'questions'> {
  questions: EditorQuestion[];
}

let seq = 0;
export const newKey = () => `q${Date.now().toString(36)}${(seq++).toString(36)}`;

/** A fresh question of this type, ready to fill in. */
export function newQuestion(type: QuizQuestionType): EditorQuestion {
  const base = { key: newKey(), type, text: '', mark: 1 };
  switch (type) {
    case 'multichoice':
      return { ...base, single: true, answers: [{ text: '', correct: true }, { text: '', correct: false }, { text: '', correct: false }] };
    case 'truefalse':
      return { ...base, trueIsCorrect: true, answers: [] };
    case 'shortanswer':
      return { ...base, answers: [{ text: '', correct: true }] };
    case 'numerical':
      return { ...base, answers: [{ text: '', correct: true, tolerance: 0 }] };
  }
}

/** Change a question's type, keeping its text and points. */
export function changeType(q: EditorQuestion, type: QuizQuestionType): EditorQuestion {
  if (q.type === type) return q;
  return { ...newQuestion(type), key: q.key, text: q.text, mark: q.mark };
}

export function emptyDraft(): EditorDraft {
  return { name: '', intro: '', timeOpen: null, timeClose: null, timeLimitMin: 0, attempts: 0, maxGrade: 20, visible: true, questions: [] };
}

export function fromDto(d: QuizDraftDto): EditorDraft {
  return { ...d, questions: d.questions.map((q) => ({ ...q, key: newKey() })) };
}

/** What the API receives (no editor keys). */
export function toDto(d: EditorDraft): QuizDraftDto {
  return { ...d, questions: d.questions.map(({ key: _key, ...q }) => q) };
}

/** Move the item at `from` by `delta` places (clamped). Returns a new array. */
export function move<T>(list: T[], from: number, delta: number): T[] {
  const to = Math.max(0, Math.min(list.length - 1, from + delta));
  if (to === from || from < 0 || from >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/**
 * Single-answer multichoice: marking a choice right unmarks the others (like a
 * radio). Several right answers: toggles just that one.
 */
export function setCorrect(q: EditorQuestion, index: number, correct: boolean): EditorQuestion {
  const single = q.single !== false;
  return {
    ...q,
    answers: q.answers.map((a, i) => (i === index ? { ...a, correct } : single && correct ? { ...a, correct: false } : a)),
  };
}

/** Switching to "one right answer" keeps only the first right choice. */
export function setSingle(q: EditorQuestion, single: boolean): EditorQuestion {
  if (!single) return { ...q, single: false };
  const first = q.answers.findIndex((a) => a.correct);
  return { ...q, single: true, answers: q.answers.map((a, i) => ({ ...a, correct: i === first })) };
}

export interface DraftProblems {
  quiz: QuizIssue[];
  /** By question key. */
  questions: Map<string, QuestionIssue[]>;
  count: number;
}

/** Everything to fix; with `questionsLocked`, the questions aren't checked (they can't change). */
export function draftProblems(d: EditorDraft, questionsLocked = false): DraftProblems {
  const quiz = quizIssues(toDto(d)).filter((i) => !(questionsLocked && i === 'questions'));
  const questions = new Map<string, QuestionIssue[]>();
  if (!questionsLocked) {
    for (const q of d.questions) {
      const issues = questionIssues(q);
      if (issues.length) questions.set(q.key, issues);
    }
  }
  const count = quiz.length + [...questions.values()].reduce((n, l) => n + l.length, 0);
  return { quiz, questions, count };
}

/** ISO string <-> the value of an <input type="datetime-local"> (local time). */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
