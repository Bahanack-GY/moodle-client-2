/**
 * Quiz editor (ADR-011), laid out like the grading view: the question list
 * on the side (select, move up / down, add by type), the selected question in
 * the middle (inline text, choices and "right answer" toggles), the settings
 * and the one primary action ("Publier le quiz") on the other side. Online
 * only; questions are locked once students have answered (Moodle's rule).
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { parseDecimal, QUIZ_LIMITS, QUIZ_QUESTION_TYPES, type QuestionIssue, type QuizQuestionType } from '@mc/types';
import {
  Add01Icon,
  AlertCircleIcon,
  Calculator01Icon,
  CheckListIcon,
  TextFontIcon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  LockIcon,
  Quiz01Icon,
  SentIcon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { errorMessage } from '../../api/errors.ts';
import { useCourse, useQuizEditor } from '../../api/queries.ts';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox, FieldError, TextArea, TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Chip, Panel, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { ConfirmDialog, Dialog, DialogContent, Menu, MenuContent, MenuItem, MenuTrigger, Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, LoadingHint } from '../../components/ui/states.tsx';
import { formatNumber } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';
import { useAfterAuthoring, useAuthoringBlock } from './useAuthoring.ts';
import {
  changeType,
  draftProblems,
  emptyDraft,
  fromDto,
  fromLocalInput,
  move,
  newQuestion,
  setCorrect,
  setSingle,
  toDto,
  toLocalInput,
  type EditorDraft,
  type EditorQuestion,
} from './quiz-draft.ts';
import '../quizzes/quiz.css';

const TYPE_ICON: Record<QuizQuestionType, typeof Quiz01Icon> = {
  multichoice: CheckListIcon,
  truefalse: CheckmarkCircle02Icon,
  shortanswer: TextFontIcon,
  numerical: Calculator01Icon,
};

/** Text field for a decimal ("1,5" or "1.5"), keeping what the user typed while it is incomplete. */
function DecimalField({ label, value, onChange, error, description, min = 0 }: { label: string; value: number; onChange: (n: number) => void; error?: string | null; description?: ReactNode; min?: number }) {
  const [text, setText] = useState(() => (Number.isFinite(value) ? formatNumber(value, 4) : ''));
  return (
    <TextField
      label={label}
      inputMode="decimal"
      value={text}
      description={description}
      error={error}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseDecimal(e.target.value);
        onChange(Number.isNaN(n) || n < min ? NaN : n);
      }}
    />
  );
}

function IntField({ label, value, onChange, error, description, max }: { label: string; value: number; onChange: (n: number) => void; error?: string | null; description?: ReactNode; max: number }) {
  return (
    <TextField
      label={label}
      type="number"
      min={0}
      max={max}
      step={1}
      value={Number.isFinite(value) ? String(value) : ''}
      description={description}
      error={error}
      onChange={(e) => onChange(e.target.value === '' ? 0 : Math.trunc(Number(e.target.value)))}
    />
  );
}

// ---------------------------------------------------------------------------
// Question list (pane 1)
// ---------------------------------------------------------------------------
function QuestionList({
  questions,
  selectedKey,
  onSelect,
  onMove,
  onAdd,
  issues,
  locked,
}: {
  questions: EditorQuestion[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onMove: (index: number, delta: number) => void;
  onAdd: (type: QuizQuestionType) => void;
  issues: Map<string, QuestionIssue[]> | null;
  locked: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Panel aria-labelledby="quiz-questions-title" className="flex flex-col gap-3 p-4 sm:p-4 lg:sticky lg:top-5 lg:self-start">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="quiz-questions-title" className="text-section">
          {t('authoring.quiz.questions')}
        </h2>
        <span className="text-caption text-muted-foreground">{t('authoring.quiz.questionsCount', { count: questions.length })}</span>
      </div>
      {questions.length === 0 ? (
        <EmptyState icon={Quiz01Icon} title={t('authoring.quiz.noQuestions')} body={t('authoring.quiz.noQuestionsBody')} className="py-4" />
      ) : (
        <ol className="flex flex-col gap-1">
          {questions.map((q, i) => {
            const selected = q.key === selectedKey;
            const bad = issues?.get(q.key);
            return (
              <li key={q.key} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onSelect(q.key)}
                  aria-current={selected ? 'true' : undefined}
                  className={cn(
                    'flex min-h-14 min-w-0 flex-1 flex-col items-start gap-0.5 rounded-xl px-3 py-2.5 text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    selected ? 'bg-primary-subtle' : 'hover:bg-muted',
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="text-body-sm font-bold">{t('authoring.quiz.questionN', { n: i + 1 })}</span>
                    <span className="text-caption text-muted-foreground">{t(`authoring.quiz.type.${q.type}`)}</span>
                  </span>
                  <span className={cn('line-clamp-2 text-caption break-words', !q.text.trim() && 'text-muted-foreground italic')}>{q.text.trim() || t('authoring.quiz.untitled')}</span>
                  {bad && (
                    <Chip tone="warning" icon={AlertCircleIcon} className="mt-1">
                      {t('authoring.quiz.toComplete')}
                    </Chip>
                  )}
                </button>
                {!locked && (
                  <span className="flex flex-col">
                    <Button variant="ghost" size="icon" className="size-9" aria-label={t('authoring.quiz.moveUp', { n: i + 1 })} disabled={i === 0} onClick={() => onMove(i, -1)}>
                      <Icon icon={ArrowUp01Icon} size={18} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-9"
                      aria-label={t('authoring.quiz.moveDown', { n: i + 1 })}
                      disabled={i === questions.length - 1}
                      onClick={() => onMove(i, 1)}
                    >
                      <Icon icon={ArrowDown01Icon} size={18} />
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {!locked && (
        <Menu>
          <MenuTrigger asChild>
            <Button variant="secondary" className="w-full" disabled={questions.length >= QUIZ_LIMITS.maxQuestions}>
              <Icon icon={Add01Icon} size={18} />
              {t('authoring.quiz.addQuestion')}
            </Button>
          </MenuTrigger>
          <MenuContent align="start">
            {QUIZ_QUESTION_TYPES.map((type) => (
              <MenuItem key={type} icon={TYPE_ICON[type]} onSelect={() => onAdd(type)} className="min-h-14 py-2">
                <span className="flex flex-col">
                  <span>{t(`authoring.quiz.type.${type}`)}</span>
                  <span className="text-caption font-normal text-muted-foreground">{t(`authoring.quiz.typeHint.${type}`)}</span>
                </span>
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Question editor (pane 2)
// ---------------------------------------------------------------------------
function AnswerRow({ children, onRemove, removeLabel, canRemove }: { children: ReactNode; onRemove: () => void; removeLabel: string; canRemove: boolean }) {
  return (
    <li className="flex items-center gap-2">
      {children}
      <Button variant="ghost" size="icon" aria-label={removeLabel} onClick={onRemove} disabled={!canRemove}>
        <Icon icon={Cancel01Icon} size={18} />
      </Button>
    </li>
  );
}

function QuestionEditor({
  q,
  n,
  onChange,
  onDelete,
  issues,
}: {
  q: EditorQuestion;
  n: number;
  onChange: (q: EditorQuestion) => void;
  onDelete: () => void;
  issues: QuestionIssue[] | null;
}) {
  const { t } = useTranslation();
  const has = (i: QuestionIssue) => !!issues?.includes(i);
  const issueText = (i: QuestionIssue) => (has(i) ? t(`authoring.quiz.issue.${i}`) : null);
  const setAnswer = (i: number, patch: Partial<EditorQuestion['answers'][number]>) =>
    onChange({ ...q, answers: q.answers.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const removeAnswer = (i: number) => onChange({ ...q, answers: q.answers.filter((_, j) => j !== i) });
  const addAnswer = (correct: boolean) => onChange({ ...q, answers: [...q.answers, { text: '', correct }] });
  const listIssues = (['choices', 'emptyChoice', 'correct', 'oneCorrect', 'answer'] as const).filter(has);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="quiz-editor-title" tabIndex={-1} className="text-section outline-none">
          {t('authoring.quiz.questionN', { n })}
        </h2>
        <Button variant="outline-destructive" size="sm" onClick={onDelete}>
          <Icon icon={Delete02Icon} size={18} />
          {t('authoring.quiz.remove')}
        </Button>
      </div>
      <div className="flex flex-col gap-1.5">
        <span aria-hidden="true" className="text-caption font-semibold">
          {t('authoring.quiz.typeLabel')}
        </span>
        <Segmented<QuizQuestionType>
          label={t('authoring.quiz.typeLabel')}
          value={q.type}
          onChange={(type) => onChange(changeType(q, type))}
          className="flex-wrap self-start rounded-2xl"
          options={QUIZ_QUESTION_TYPES.map((type) => ({ value: type, label: t(`authoring.quiz.type.${type}`) }))}
        />
        <p className="text-caption text-muted-foreground">{t(`authoring.quiz.typeHint.${q.type}`)}</p>
      </div>
      <TextArea
        label={t('authoring.quiz.text')}
        value={q.text}
        rows={3}
        maxLength={QUIZ_LIMITS.maxText}
        onChange={(e) => onChange({ ...q, text: e.target.value })}
        error={issueText('text')}
        className="min-h-24"
      />
      <div className="max-w-40">
        <DecimalField key={`mark-${q.key}`} label={t('authoring.quiz.mark')} value={q.mark} onChange={(mark) => onChange({ ...q, mark })} error={issueText('mark')} />
      </div>

      {q.type === 'multichoice' && (
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-2 text-subsection">{t('authoring.quiz.choices')}</legend>
          <Segmented<'single' | 'multiple'>
            label={t('authoring.quiz.answerMode')}
            value={q.single === false ? 'multiple' : 'single'}
            onChange={(v) => onChange(setSingle(q, v === 'single'))}
            className="self-start"
            options={[
              { value: 'single', label: t('authoring.quiz.single') },
              { value: 'multiple', label: t('authoring.quiz.multiple') },
            ]}
          />
          <ul className="flex flex-col gap-2">
            {q.answers.map((a, i) => (
              <AnswerRow key={i} onRemove={() => removeAnswer(i)} removeLabel={t('authoring.quiz.removeChoice', { n: i + 1 })} canRemove={q.answers.length > 2}>
                <label
                  className={cn(
                    'flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 text-caption font-semibold',
                    a.correct ? 'border-success bg-success-subtle text-success-subtle-foreground' : 'border-border-strong text-muted-foreground hover:bg-muted',
                  )}
                >
                  <input
                    type={q.single === false ? 'checkbox' : 'radio'}
                    name={`correct-${q.key}`}
                    checked={a.correct}
                    onChange={(e) => onChange(setCorrect(q, i, e.target.checked))}
                    className="size-[1.125rem] accent-[var(--success)]"
                    aria-label={t('authoring.quiz.correctN', { n: i + 1 })}
                  />
                  <span aria-hidden="true" className="hidden sm:inline">
                    {t('authoring.quiz.correct')}
                  </span>
                </label>
                <TextField
                  label={t('authoring.quiz.choiceN', { n: i + 1 })}
                  hideLabel
                  placeholder={t('authoring.quiz.choiceN', { n: i + 1 })}
                  value={a.text}
                  maxLength={QUIZ_LIMITS.maxText}
                  onChange={(e) => setAnswer(i, { text: e.target.value })}
                  containerClassName="min-w-0 flex-1"
                />
              </AnswerRow>
            ))}
          </ul>
          <Button variant="ghost" className="self-start" onClick={() => addAnswer(false)} disabled={q.answers.length >= QUIZ_LIMITS.maxAnswers}>
            <Icon icon={Add01Icon} size={18} />
            {t('authoring.quiz.addChoice')}
          </Button>
        </fieldset>
      )}

      {q.type === 'truefalse' && (
        <div className="flex flex-col gap-1.5">
          <span className="text-caption font-semibold">{t('authoring.quiz.trueIs')}</span>
          <Segmented<'true' | 'false'>
            label={t('authoring.quiz.trueIs')}
            value={q.trueIsCorrect === false ? 'false' : 'true'}
            onChange={(v) => onChange({ ...q, trueIsCorrect: v === 'true' })}
            className="self-start"
            options={[
              { value: 'true', label: t('authoring.quiz.true') },
              { value: 'false', label: t('authoring.quiz.false') },
            ]}
          />
        </div>
      )}

      {q.type === 'shortanswer' && (
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1 text-subsection">{t('authoring.quiz.accepted')}</legend>
          <p className="text-caption text-muted-foreground">{t('authoring.quiz.acceptedHint')}</p>
          <ul className="flex flex-col gap-2">
            {q.answers.map((a, i) => (
              <AnswerRow key={i} onRemove={() => removeAnswer(i)} removeLabel={t('authoring.quiz.removeAccepted', { n: i + 1 })} canRemove={q.answers.length > 1}>
                <TextField
                  label={t('authoring.quiz.acceptedN', { n: i + 1 })}
                  hideLabel
                  placeholder={t('authoring.quiz.acceptedN', { n: i + 1 })}
                  value={a.text}
                  maxLength={255}
                  onChange={(e) => setAnswer(i, { text: e.target.value })}
                  containerClassName="min-w-0 flex-1"
                />
              </AnswerRow>
            ))}
          </ul>
          <Button variant="ghost" className="self-start" onClick={() => addAnswer(true)} disabled={q.answers.length >= QUIZ_LIMITS.maxAnswers}>
            <Icon icon={Add01Icon} size={18} />
            {t('authoring.quiz.addAccepted')}
          </Button>
        </fieldset>
      )}

      {q.type === 'numerical' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label={t('authoring.quiz.number')}
            inputMode="decimal"
            value={q.answers[0]?.text ?? ''}
            onChange={(e) => onChange({ ...q, answers: [{ ...(q.answers[0] ?? { correct: true, tolerance: 0 }), text: e.target.value }] })}
            error={issueText('number')}
          />
          <DecimalField
            key={`tol-${q.key}`}
            label={t('authoring.quiz.tolerance')}
            value={q.answers[0]?.tolerance ?? 0}
            onChange={(tolerance) => onChange({ ...q, answers: [{ ...(q.answers[0] ?? { text: '', correct: true }), tolerance: Number.isNaN(tolerance) ? -1 : tolerance }] })}
            error={issueText('tolerance')}
          />
        </div>
      )}

      {listIssues.length > 0 && (
        <div className="flex flex-col gap-1">
          {listIssues.map((i) => (
            <FieldError key={i} id={`issue-${q.key}-${i}`}>
              {t(`authoring.quiz.issue.${i}`)}
            </FieldError>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Preview (what students will see, right answers marked)
// ---------------------------------------------------------------------------
function Preview({ draft }: { draft: EditorDraft }) {
  const { t } = useTranslation();
  if (draft.questions.length === 0) return <p className="text-body-sm text-muted-foreground">{t('authoring.quiz.previewEmpty')}</p>;
  return (
    <ol className="flex flex-col gap-6">
      {draft.questions.map((q, i) => (
        <li key={q.key} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-subsection">{t('quizzes.player.question', { n: i + 1, total: draft.questions.length })}</h3>
            <span className="text-caption text-muted-foreground">{t('quizzes.player.marks', { marks: Number.isFinite(q.mark) ? formatNumber(q.mark) : '—' })}</span>
          </div>
          <div className="quiz-question">
            <div className="qtext whitespace-pre-line">{q.text.trim() || t('authoring.quiz.untitled')}</div>
            {(q.type === 'multichoice' || q.type === 'truefalse') && (
              <div className="answer">
                {(q.type === 'truefalse'
                  ? [
                      { text: t('authoring.quiz.true'), correct: q.trueIsCorrect !== false },
                      { text: t('authoring.quiz.false'), correct: q.trueIsCorrect === false },
                    ]
                  : q.answers.filter((a) => a.text.trim())
                ).map((a, j) => (
                  <div key={j}>
                    <input type={q.type === 'multichoice' && q.single === false ? 'checkbox' : 'radio'} disabled checked={a.correct} readOnly aria-label={a.text} />
                    <span className="flex-1">{a.text}</span>
                    {a.correct && (
                      <Chip tone="success" icon={CheckmarkCircle02Icon}>
                        {t('authoring.quiz.correct')}
                      </Chip>
                    )}
                  </div>
                ))}
              </div>
            )}
            {(q.type === 'shortanswer' || q.type === 'numerical') && (
              <p className="text-body-sm text-muted-foreground">
                {t('authoring.quiz.previewAnswer', {
                  answer:
                    q.type === 'numerical'
                      ? `${q.answers[0]?.text ?? ''}${q.answers[0]?.tolerance ? ` ± ${formatNumber(q.answers[0].tolerance)}` : ''}`
                      : q.answers.map((a) => a.text.trim()).filter(Boolean).join(' / '),
                })}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export function QuizEditorPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { courseId = '', moduleId } = useParams();
  const [params] = useSearchParams();
  const sectionId = params.get('section');
  const isNew = !moduleId;
  const course = useCourse(courseId);
  const editor = useQuizEditor(moduleId ?? null);
  const block = useAuthoringBlock(true);
  const after = useAfterAuthoring();

  const [draft, setDraft] = useState<EditorDraft | null>(() => (isNew ? { ...emptyDraft(), questions: [newQuestion('multichoice')] } : null));
  const [selectedKey, setSelectedKey] = useState<string | null>(() => draft?.questions[0]?.key ?? null);
  const [attempted, setAttempted] = useState(false);
  const [preview, setPreview] = useState(false);
  const [removeKey, setRemoveKey] = useState<string | null>(null);

  useEffect(() => {
    if (!isNew && editor.data && !draft) {
      const d = fromDto(editor.data);
      setDraft(d);
      setSelectedKey(d.questions[0]?.key ?? null);
    }
  }, [isNew, editor.data, draft]);

  usePageTitle(isNew ? t('authoring.quiz.newTitle') : t('authoring.quiz.editTitle'), course.data?.title);

  const locked = !isNew && !!editor.data?.locked;
  const problems = useMemo(() => (draft ? draftProblems(draft, locked) : null), [draft, locked]);

  const save = useMutation({
    mutationFn: async (d: EditorDraft) => {
      if (isNew) return endpoints.authoring.createQuiz(courseId, { ...toDto(d), sectionId: sectionId ?? '' });
      return endpoints.authoring.updateQuiz(moduleId!, toDto(d));
    },
    onSuccess: async () => {
      await after(courseId);
      toast.success(isNew ? t('authoring.toast.quizCreated') : t('authoring.toast.quizSaved'));
      void navigate(`/courses/${encodeURIComponent(courseId)}`);
    },
  });

  const back = (
    <Link to={`/courses/${encodeURIComponent(courseId)}`} className="inline-flex min-h-11 items-center gap-1.5 self-start text-body-sm font-semibold text-primary hover:underline">
      <Icon icon={ArrowLeft01Icon} size={18} />
      {t('authoring.quiz.backToCourse')}
    </Link>
  );

  if (!isNew && editor.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-11 w-48" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[18rem_minmax(0,1fr)_20rem]">
          <Skeleton className="h-72 rounded-3xl" />
          <Skeleton className="h-96 rounded-3xl" />
          <Skeleton className="h-96 rounded-3xl" />
        </div>
        <LoadingHint />
      </div>
    );
  }
  if (!isNew && editor.isError) {
    return (
      <>
        {back}
        <ErrorPanel error={editor.error} onRetry={() => void editor.refetch()} />
      </>
    );
  }
  if (!draft || !problems) return null;

  const update = (patch: Partial<EditorDraft>) => setDraft({ ...draft, ...patch });
  const updateQuestion = (q: EditorQuestion) => update({ questions: draft.questions.map((x) => (x.key === q.key ? q : x)) });
  const selectedIndex = draft.questions.findIndex((q) => q.key === selectedKey);
  const selected = selectedIndex >= 0 ? draft.questions[selectedIndex]! : null;
  const quizIssue = (i: (typeof problems.quiz)[number]) => (attempted && problems.quiz.includes(i) ? t(`authoring.quiz.quizIssue.${i}`) : null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (block) return;
    setAttempted(true);
    if (problems.count > 0) {
      // Show the first question that needs work (the settings show their own errors).
      const firstBad = draft.questions.find((q) => problems.questions.has(q.key));
      if (problems.quiz.length === 0 && firstBad) setSelectedKey(firstBad.key);
      return;
    }
    save.mutate(draft);
  };

  const add = (type: QuizQuestionType) => {
    const q = newQuestion(type);
    update({ questions: [...draft.questions, q] });
    setSelectedKey(q.key);
    requestAnimationFrame(() => document.getElementById('quiz-editor-title')?.focus());
  };

  const primaryLabel = save.isPending ? (isNew ? t('authoring.quiz.publishing') : t('authoring.quiz.saving')) : isNew ? t('authoring.quiz.publish') : t('authoring.quiz.save');
  const primary = (
    <Button type="submit" size="lg" className="w-full" aria-disabled={block ? true : undefined} disabled={save.isPending} aria-busy={save.isPending || undefined}>
      {save.isPending ? <Spinner /> : <Icon icon={SentIcon} />}
      {primaryLabel}
    </Button>
  );

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4 md:gap-5">
      {back}
      {block && (
        <p role="status" className="flex items-start gap-3 rounded-xl bg-warning-subtle p-4 text-body-sm font-semibold text-warning-subtle-foreground">
          <Icon icon={AlertCircleIcon} className="shrink-0" />
          {block}
        </p>
      )}
      {locked && (
        <p role="status" className="flex items-start gap-3 rounded-xl bg-info-subtle p-4 text-body-sm font-semibold text-info-subtle-foreground">
          <Icon icon={LockIcon} className="shrink-0" />
          {t('authoring.quiz.locked')}
        </p>
      )}
      {!isNew && (editor.data?.unsupported ?? 0) > 0 && (
        <p role="status" className="flex items-start gap-3 rounded-xl bg-muted p-4 text-body-sm">
          <Icon icon={AlertCircleIcon} className="shrink-0" />
          {t('authoring.quiz.unsupported', { count: editor.data!.unsupported })}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-[18rem_minmax(0,1fr)_20rem]">
        <QuestionList
          questions={draft.questions}
          selectedKey={selectedKey}
          onSelect={setSelectedKey}
          onMove={(i, d) => update({ questions: move(draft.questions, i, d) })}
          onAdd={add}
          issues={attempted ? problems.questions : null}
          locked={locked}
        />

        <Panel aria-labelledby={selected ? 'quiz-editor-title' : undefined} className="flex min-w-0 flex-col gap-4 lg:self-start">
          {selected ? (
            <fieldset disabled={locked} className="flex min-w-0 flex-col gap-4">
              <QuestionEditor
                key={selected.key}
                q={selected}
                n={selectedIndex + 1}
                onChange={updateQuestion}
                onDelete={() => setRemoveKey(selected.key)}
                issues={attempted ? (problems.questions.get(selected.key) ?? null) : null}
              />
            </fieldset>
          ) : (
            <EmptyState icon={Quiz01Icon} title={t('authoring.quiz.noQuestions')} body={t('authoring.quiz.noQuestionsBody')} />
          )}
        </Panel>

        <Panel aria-labelledby="quiz-settings-title" className="flex flex-col gap-4 lg:self-start">
          <h2 id="quiz-settings-title" className="text-section">
            {t('authoring.quiz.settings')}
          </h2>
          <TextField label={t('authoring.quiz.name')} value={draft.name} maxLength={QUIZ_LIMITS.maxName} onChange={(e) => update({ name: e.target.value })} error={quizIssue('name')} required />
          <TextArea label={t('authoring.quiz.intro')} value={draft.intro} rows={3} className="min-h-24" onChange={(e) => update({ intro: e.target.value })} />
          <TextField
            label={t('authoring.quiz.timeOpen')}
            type="datetime-local"
            value={toLocalInput(draft.timeOpen)}
            onChange={(e) => update({ timeOpen: fromLocalInput(e.target.value) })}
          />
          <TextField
            label={t('authoring.quiz.timeClose')}
            type="datetime-local"
            value={toLocalInput(draft.timeClose)}
            onChange={(e) => update({ timeClose: fromLocalInput(e.target.value) })}
            description={t('authoring.quiz.datesHint')}
            error={quizIssue('dates')}
          />
          <IntField
            label={t('authoring.quiz.timeLimit')}
            value={draft.timeLimitMin}
            max={24 * 60}
            onChange={(timeLimitMin) => update({ timeLimitMin })}
            description={t('authoring.quiz.timeLimitHint')}
            error={quizIssue('timeLimit')}
          />
          <div className="grid grid-cols-2 gap-3">
            <IntField
              label={t('authoring.quiz.attempts')}
              value={draft.attempts}
              max={100}
              onChange={(attempts) => update({ attempts })}
              description={t('authoring.quiz.attemptsHint')}
              error={quizIssue('attempts')}
            />
            <DecimalField label={t('authoring.quiz.maxGrade')} value={draft.maxGrade} onChange={(maxGrade) => update({ maxGrade })} error={quizIssue('maxGrade')} />
          </div>
          <Checkbox label={t('authoring.quiz.visible')} checked={draft.visible} onChange={(e) => update({ visible: e.target.checked })} />
          {quizIssue('questions') && <FieldError id="quiz-issue-questions">{quizIssue('questions')}</FieldError>}
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            {attempted && problems.count > 0 && (
              <p role="alert" className="flex items-start gap-2 rounded-lg bg-warning-subtle p-3 text-body-sm font-semibold text-warning-subtle-foreground">
                <Icon icon={AlertCircleIcon} size={18} className="mt-0.5 shrink-0" />
                {t('authoring.quiz.fixErrors', { count: problems.count })}
              </p>
            )}
            {save.error && (
              <p role="alert" className="rounded-lg bg-destructive-subtle p-3 text-body-sm text-destructive-subtle-foreground">
                {errorMessage(t, save.error)}
              </p>
            )}
            {block ? <Tooltip content={block}>{primary}</Tooltip> : primary}
            <Button variant="outline" className="w-full" onClick={() => setPreview(true)}>
              <Icon icon={ViewIcon} size={18} />
              {t('authoring.quiz.preview')}
            </Button>
          </div>
        </Panel>
      </div>

      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent title={t('authoring.quiz.previewTitle', { name: draft.name.trim() || t('authoring.quiz.newTitle') })} description={t('authoring.quiz.previewHint')} size="lg">
          <Preview draft={draft} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!removeKey}
        onOpenChange={(o) => !o && setRemoveKey(null)}
        title={t('authoring.quiz.removeTitle', { n: draft.questions.findIndex((q) => q.key === removeKey) + 1 })}
        description={t('authoring.quiz.removeBody')}
        confirmLabel={t('authoring.quiz.remove')}
        destructive
        onConfirm={() => {
          const i = draft.questions.findIndex((q) => q.key === removeKey);
          const rest = draft.questions.filter((q) => q.key !== removeKey);
          update({ questions: rest });
          setSelectedKey(rest[Math.min(i, rest.length - 1)]?.key ?? null);
          setRemoveKey(null);
        }}
      />
    </form>
  );
}
