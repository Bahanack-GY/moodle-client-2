/**
 * One question per page, free navigation, autosave (debounced) + "Enregistrer",
 * "Terminer et envoyer" behind a confirmation. Moodle's question HTML is
 * sanitised (lib/quiz-html.ts) and its native form controls are used as is;
 * we read/restore their values ourselves (only q<id>:<slot>_… answer fields,
 * never Moodle's :sequencecheck / :flagged bookkeeping).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { QuizAnswerDto, QuizAttemptDto } from '@mc/types';
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  CircleIcon,
  FloppyDiskIcon,
  SentIcon,
  TaskDone01Icon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { errorMessage } from '../../api/errors.ts';
import { Button } from '../../components/ui/button.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Panel, ProgressBar } from '../../components/ui/misc.tsx';
import { ConfirmDialog } from '../../components/ui/overlay.tsx';
import { collectAnswers, isSlotAnswered, mergeSlotAnswers, restoreAnswers, sanitizeQuizHtml, answersForSlot } from '../../lib/quiz-html.ts';
import { formatNumber, formatTime } from '../../lib/format.ts';
import { getRuntime } from '../../runtime.ts';
import { cn } from '../../lib/utils.ts';
import './quiz.css';

const AUTOSAVE_MS = 1500;

export function QuizPlayer({ attempt, onAttempt }: { attempt: QuizAttemptDto; onAttempt: (a: QuizAttemptDto) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const desktop = getRuntime().client === 'desktop';
  const pages = useMemo(() => [...attempt.pages].sort((a, b) => a.page - b.page || a.slot - b.slot), [attempt.pages]);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<QuizAnswerDto[]>(attempt.answers);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const page = pages[index]!;
  const html = useMemo(() => sanitizeQuizHtml(page.html), [page.html]);

  const save = useMutation({
    mutationFn: (finish: boolean) => endpoints.saveQuizAnswers(attempt.id, { answers: answersRef.current, finish }),
    onSuccess: (res, finish) => {
      setDirty(false);
      setSaveError(null);
      setSavedAt(new Date());
      onAttempt(res);
      void qc.invalidateQueries({ queryKey: ['quizzes', 'list'] });
      if (desktop) void qc.invalidateQueries({ queryKey: qk.sync });
      if (finish) toast.success(res.state === 'finished' ? t('quizzes.result.finishedToast') : t('quizzes.result.queuedToast'));
    },
    onError: (e) => setSaveError(`${t('quizzes.player.saveError')} ${errorMessage(t, e)}`),
  });
  const saveRef = useRef(save.mutate);
  saveRef.current = save.mutate;

  const flushTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => flushTimer, []);

  // Put the saved answers of this page back into Moodle's controls.
  useLayoutEffect(() => {
    if (containerRef.current) restoreAnswers(containerRef.current, answersForSlot(answersRef.current, page.slot));
  }, [html, page.slot]);

  const onFieldChange = useCallback(() => {
    const root = containerRef.current;
    if (!root) return;
    const fresh = collectAnswers(root);
    setAnswers((prev) => {
      const next = mergeSlotAnswers(prev, page.slot, fresh);
      answersRef.current = next;
      return next;
    });
    setDirty(true);
    flushTimer();
    timer.current = setTimeout(() => saveRef.current(false), AUTOSAVE_MS);
  }, [page.slot]);

  // Native listeners: the controls come from Moodle's HTML, not from React.
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, label, select, textarea, a')) return;
      // Moodle multichoice rows label the radio with aria-labelledby (a div),
      // so clicking the text must select the radio for us.
      const row = target.closest('.answer > div');
      const input = row?.querySelector<HTMLInputElement>('input[type="radio"], input[type="checkbox"]');
      if (input && !input.disabled) input.click();
    };
    root.addEventListener('change', onFieldChange);
    root.addEventListener('input', onFieldChange);
    root.addEventListener('click', onClick);
    return () => {
      root.removeEventListener('change', onFieldChange);
      root.removeEventListener('input', onFieldChange);
      root.removeEventListener('click', onClick);
    };
  }, [onFieldChange]);

  const answeredCount = pages.filter((p) => isSlotAnswered(answers, p.slot)).length;
  const unanswered = pages.length - answeredCount;

  const go = (i: number) => {
    setIndex(Math.max(0, Math.min(pages.length - 1, i)));
    // Move focus to the question heading so screen readers hear the new question.
    requestAnimationFrame(() => document.getElementById('quiz-question-title')?.focus());
  };

  const status = save.isPending
    ? t('quizzes.player.saving')
    : saveError
      ? null
      : dirty
        ? t('quizzes.player.unsaved')
        : savedAt
          ? desktop
            ? t('quizzes.player.savedDevice', { time: formatTime(savedAt) })
            : t('quizzes.player.savedServer', { time: formatTime(savedAt) })
          : null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-5">
      <Panel aria-labelledby="quiz-question-title" className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="quiz-question-title" tabIndex={-1} className="text-section outline-none">
              {t('quizzes.player.question', { n: page.number, total: pages.length })}
            </h2>
            <span className="text-caption text-muted-foreground">{t('quizzes.player.marks', { marks: formatNumber(page.maxMark) })}</span>
          </div>
          <div className="flex items-center gap-3">
            <ProgressBar value={pages.length ? (answeredCount / pages.length) * 100 : 0} label={t('quizzes.player.progressLabel')} />
            <span className="shrink-0 text-caption font-semibold text-muted-foreground tabular-nums">
              {t('quizzes.player.progress', { answered: answeredCount, total: pages.length })}
            </span>
          </div>
        </div>
        {/* Sanitised Moodle question HTML (lib/quiz-html.ts). */}
        <div ref={containerRef} className="quiz-question" dangerouslySetInnerHTML={{ __html: html }} />
        <div className="grid grid-cols-2 gap-2 border-t border-border pt-4 sm:flex sm:justify-between">
          <Button variant="outline" onClick={() => go(index - 1)} disabled={index === 0} className="whitespace-normal py-2 text-center">
            <Icon icon={ArrowLeft01Icon} size={18} />
            {t('quizzes.player.previous')}
          </Button>
          {index < pages.length - 1 ? (
            <Button onClick={() => go(index + 1)} className="whitespace-normal py-2 text-center">
              {t('quizzes.player.next')}
              <Icon icon={ArrowRight01Icon} size={18} />
            </Button>
          ) : (
            // Last question: the one next step is to review and submit.
            <Button
              onClick={() => {
                flushTimer();
                setConfirm(true);
              }}
              disabled={save.isPending}
              className="whitespace-normal py-2 text-center"
            >
              <Icon icon={TaskDone01Icon} size={18} />
              {t('quizzes.player.reviewAndFinish')}
            </Button>
          )}
        </div>
      </Panel>

      <aside className="flex flex-col gap-4" aria-label={t('quizzes.player.label')}>
        <Panel className="flex flex-col gap-3">
          <h2 className="text-subsection">{t('quizzes.player.navigator')}</h2>
          <nav aria-label={t('quizzes.player.navigator')}>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))] gap-2">
              {pages.map((p, i) => {
                const answered = isSlotAnswered(answers, p.slot);
                return (
                  <li key={p.slot}>
                    <button
                      type="button"
                      onClick={() => go(i)}
                      aria-current={i === index ? 'step' : undefined}
                      className={cn(
                        'flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-micro font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                        i === index ? 'border-primary bg-primary-subtle text-primary-subtle-foreground ring-1 ring-primary' : 'border-border-strong bg-card text-foreground hover:bg-muted',
                      )}
                    >
                      <span className="flex items-center gap-1 text-body-sm font-bold">
                        <span className="sr-only">{t('quizzes.player.questionShort')}</span> {p.number}
                        <Icon icon={answered ? CheckmarkCircle02Icon : CircleIcon} size={16} className={answered ? 'text-success' : 'text-muted-foreground'} />
                      </span>
                      <span className="sr-only">,</span>{' '}
                      <span>{answered ? t('quizzes.player.answered') : t('quizzes.player.notAnswered')}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </Panel>
        <Panel className="flex flex-col gap-3">
          <p role="status" aria-live="polite" className="flex min-h-5 items-center gap-1.5 text-caption text-muted-foreground">
            {save.isPending ? <Spinner size={14} /> : status ? <Icon icon={FloppyDiskIcon} size={14} /> : null}
            {status}
          </p>
          {saveError && (
            <p role="alert" className="rounded-lg bg-destructive-subtle p-2 text-caption text-destructive-subtle-foreground">
              {saveError}
            </p>
          )}
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => {
              flushTimer();
              save.mutate(false);
            }}
            disabled={save.isPending}
          >
            <Icon icon={FloppyDiskIcon} size={18} />
            {t('quizzes.player.save')}
          </Button>
          <Button
            className="w-full"
            onClick={() => {
              flushTimer();
              setConfirm(true);
            }}
            disabled={save.isPending}
          >
            <Icon icon={SentIcon} size={18} />
            {t('quizzes.player.finish')}
          </Button>
        </Panel>
      </aside>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('quizzes.player.confirmTitle')}
        description={t('quizzes.player.confirmBody')}
        confirmLabel={t('quizzes.player.confirm')}
        busy={save.isPending}
        onConfirm={() =>
          save.mutate(true, {
            onSettled: () => setConfirm(false),
          })
        }
      >
        <p className={cn('rounded-lg p-3 text-body-sm font-semibold', unanswered > 0 ? 'bg-warning-subtle text-warning-subtle-foreground' : 'bg-muted text-foreground')}>
          {unanswered > 0 ? t('quizzes.player.confirmUnanswered', { count: unanswered }) : t('quizzes.player.confirmAllAnswered')}
        </p>
        {/* Review before sending: every question, its state, one tap to go back to it. */}
        <div className="flex flex-col gap-1.5">
          <h3 className="text-caption font-semibold">{t('quizzes.player.reviewList')}</h3>
          <ul className="grid max-h-56 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
            {pages.map((p, i) => {
              const answered = isSlotAnswered(answers, p.slot);
              return (
                <li key={p.slot}>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirm(false);
                      go(i);
                    }}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-border px-3 text-body-sm font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span>
                      {t('quizzes.player.questionShort')} {p.number}
                      <span className="sr-only">,</span>
                    </span>
                    <span className={cn('inline-flex items-center gap-1 text-caption', answered ? 'text-success' : 'text-warning-subtle-foreground')}>
                      <Icon icon={answered ? CheckmarkCircle02Icon : CircleIcon} size={16} />
                      {answered ? t('quizzes.player.answered') : t('quizzes.player.notAnswered')}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </ConfirmDialog>
    </div>
  );
}
