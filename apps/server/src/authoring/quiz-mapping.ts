import type { MoodleQuizDefinition } from '@mc/moodle';
import {
  QUIZ_QUESTION_TYPES,
  answerFractions,
  escapeHtml,
  htmlToPlain,
  parseDecimal,
  plainToHtml,
  type QuizDraftDto,
  type QuizEditorDto,
  type QuizQuestionDraft,
  type QuizQuestionType,
} from '@mc/types';

/**
 * Untrusted JSON -> a well-typed draft (unknown fields dropped, wrong types
 * become empty values that validation then reports). Never throws.
 */
export function readQuizDraft(body: unknown): QuizDraftDto & { sectionId?: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const str = (v: unknown, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const num = (v: unknown, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);
  const date = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const questions = Array.isArray(b.questions) ? b.questions.slice(0, 101) : [];
  return {
    ...(typeof b.sectionId === 'string' ? { sectionId: b.sectionId } : {}),
    name: str(b.name, 300).trim(),
    intro: str(b.intro, 20_000),
    timeOpen: date(b.timeOpen),
    timeClose: date(b.timeClose),
    timeLimitMin: num(b.timeLimitMin, 0),
    attempts: num(b.attempts, 0),
    maxGrade: num(b.maxGrade, 20),
    visible: b.visible !== false,
    questions: questions.map((raw): QuizQuestionDraft => {
      const q = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const answers = Array.isArray(q.answers) ? q.answers.slice(0, 11) : [];
      return {
        type: (QUIZ_QUESTION_TYPES as readonly unknown[]).includes(q.type) ? (q.type as QuizQuestionType) : ('invalid' as QuizQuestionType),
        text: str(q.text),
        mark: num(q.mark, 1),
        single: q.single !== false,
        trueIsCorrect: q.trueIsCorrect !== false,
        answers: answers.map((a) => {
          const x = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
          return { text: str(x.text, 1000), correct: x.correct === true, tolerance: num(x.tolerance, 0) };
        }),
      };
    }),
  };
}

const unix = (iso: string | null) => (iso ? Math.floor(Date.parse(iso) / 1000) : 0);

/** A validated draft -> what local_mcauthoring_save_quiz takes. */
export function toMoodleQuiz(d: QuizDraftDto): MoodleQuizDefinition {
  return {
    name: d.name.trim(),
    intro: plainToHtml(d.intro),
    timeopen: unix(d.timeOpen),
    timeclose: unix(d.timeClose),
    timelimit: Math.round(d.timeLimitMin) * 60,
    attempts: d.attempts,
    grade: d.maxGrade,
    visible: d.visible,
    questions: d.questions.map((q) => {
      const filled = { ...q, answers: q.answers.filter((a) => a.text.trim() !== '') };
      const fractions = answerFractions(filled);
      const base = { qtype: q.type, text: plainToHtml(q.text), mark: q.mark, single: q.single !== false, trueiscorrect: q.trueIsCorrect !== false };
      switch (q.type) {
        case 'multichoice':
          return { ...base, answers: filled.answers.map((a, i) => ({ text: escapeHtml(a.text.trim()), fraction: fractions[i]!, tolerance: 0 })) };
        case 'shortanswer':
          return { ...base, answers: filled.answers.map((a) => ({ text: a.text.trim(), fraction: 1, tolerance: 0 })) };
        case 'numerical': {
          const a = filled.answers[0]!;
          return { ...base, answers: [{ text: String(parseDecimal(a.text)), fraction: 1, tolerance: Math.abs(a.tolerance ?? 0) }] };
        }
        default:
          return { ...base, answers: [] };
      }
    }),
  };
}

/** What local_mcauthoring_get_quiz returned -> the editor's model. */
export function fromMoodleQuiz(m: MoodleQuizDefinition & { hasattempts: boolean }, moduleId: string): QuizEditorDto {
  const supported = m.questions.filter((q) => (QUIZ_QUESTION_TYPES as readonly string[]).includes(q.qtype));
  const unsupported = m.questions.length - supported.length;
  const iso = (s: number) => (s > 0 ? new Date(s * 1000).toISOString() : null);
  return {
    moduleId,
    name: m.name,
    intro: htmlToPlain(m.intro),
    timeOpen: iso(m.timeopen),
    timeClose: iso(m.timeclose),
    timeLimitMin: Math.round(m.timelimit / 60),
    attempts: m.attempts,
    maxGrade: m.grade,
    visible: m.visible,
    // Replacing the questions would drop the ones this editor can't show.
    locked: m.hasattempts || unsupported > 0,
    unsupported,
    questions: supported.map((q): QuizQuestionDraft => {
      const type = q.qtype as QuizQuestionType;
      const base = { type, text: htmlToPlain(q.text), mark: q.mark };
      switch (type) {
        case 'multichoice':
          return { ...base, single: q.single, answers: q.answers.map((a) => ({ text: htmlToPlain(a.text), correct: a.fraction > 0 })) };
        case 'truefalse':
          return { ...base, trueIsCorrect: q.trueiscorrect, answers: [] };
        case 'shortanswer':
          return { ...base, answers: q.answers.filter((a) => a.fraction > 0 && a.text !== '*').map((a) => ({ text: a.text, correct: true })) };
        case 'numerical': {
          const a = q.answers.find((x) => x.fraction > 0 && x.text !== '*') ?? q.answers[0];
          return { ...base, answers: a ? [{ text: a.text, correct: true, tolerance: a.tolerance }] : [] };
        }
      }
    }),
  };
}
