/**
 * Quiz page (ADR-006): presentation, "Préparer pour le hors ligne" (needs the
 * network once), the player, and the queued / finished / conflict states.
 */
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiErrorCode, type QuizAttemptDto, type QuizDto } from '@mc/types';
import {
  AlertCircleIcon,
  ArrowLeft01Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  CloudDownloadIcon,
  CloudUploadIcon,
  InformationCircleIcon,
  PlayIcon,
  TaskDone01Icon,
  Timer01Icon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk, useQuiz } from '../../api/queries.ts';
import { errorMessage } from '../../api/errors.ts';
import { isApiError } from '../../api/client.ts';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Button, buttonVariants } from '../../components/ui/button.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Meter, Panel, PanelHeader, Skeleton } from '../../components/ui/misc.tsx';
import { Tooltip } from '../../components/ui/overlay.tsx';
import { ErrorPanel, LoadingHint } from '../../components/ui/states.tsx';
import { sanitizeHtml } from '../../lib/sanitize.ts';
import { isSlotAnswered } from '../../lib/quiz-html.ts';
import { formatLongDate, formatNumber, formatTime } from '../../lib/format.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { getCapabilities } from '../../runtime.ts';
import { cn } from '../../lib/utils.ts';
import { OfflineBadge, QuizStatusChip, isFinishQueued, quizStatus } from './shared.tsx';
import { QuizPlayer } from './QuizPlayer.tsx';
import { TeacherQuizActions, TeacherQuizResults } from './TeacherQuizView.tsx';
import { useAuth } from '../../auth/AuthProvider.tsx';

function Banner({ tone, icon, title, children }: { tone: 'warning' | 'destructive'; icon: typeof AlertCircleIcon; title: string; children?: React.ReactNode }) {
  return (
    <div
      role="status"
      className={
        tone === 'warning'
          ? 'flex items-start gap-3 rounded-xl bg-warning-subtle p-4 text-warning-subtle-foreground'
          : 'flex items-start gap-3 rounded-xl bg-destructive-subtle p-4 text-destructive-subtle-foreground'
      }
    >
      <Icon icon={icon} className="mt-0.5 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="text-body-sm font-bold">{title}</p>
        {children && <p className="text-body-sm">{children}</p>}
      </div>
    </div>
  );
}

function Meta({ quiz }: { quiz: QuizDto }) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-body-sm text-muted-foreground">
      <li className="inline-flex items-center gap-1.5">
        <Icon icon={TaskDone01Icon} size={18} />
        {t('quizzes.detail.maxGrade', { max: formatNumber(quiz.maxGrade) })}
      </li>
      <li className="inline-flex items-center gap-1.5">
        <Icon icon={Timer01Icon} size={18} />
        {quiz.timeLimit > 0 ? t('quizzes.detail.timeLimit', { minutes: Math.round(quiz.timeLimit / 60) }) : t('quizzes.detail.noTimeLimit')}
      </li>
      <li className="inline-flex items-center gap-1.5">
        <Icon icon={Calendar03Icon} size={18} />
        {quiz.timeClose
          ? t('quizzes.detail.timeClose', { date: formatLongDate(quiz.timeClose), time: formatTime(quiz.timeClose) })
          : t('quizzes.detail.noTimeClose')}
      </li>
    </ul>
  );
}

function StartPanel({ quiz, onStarted }: { quiz: QuizDto; onStarted: (a: QuizAttemptDto) => void }) {
  const { t } = useTranslation();
  const { online } = useSync();
  const start = useMutation({ mutationFn: () => endpoints.startQuizAttempt(quiz.id), onSuccess: onStarted });
  // One primary action everywhere: "Commencer". On desktop it first stores the
  // quiz on the device (offline copy); the web has no device store at all.
  const offlinePrep = quiz.allowOffline && getCapabilities().deviceStorage;
  const label = t('quizzes.detail.start');
  const disabledReason = online ? null : t('quizzes.detail.needsNetwork');
  const err = start.error;
  const errText = err
    ? isApiError(err) && (err.code === ApiErrorCode.CENTRAL_UNREACHABLE || err.isNetwork)
      ? t('quizzes.detail.needsNetwork')
      : errorMessage(t, err)
    : null;

  const button = (
    <Button
      size="lg"
      onClick={disabledReason ? undefined : () => start.mutate()}
      aria-disabled={disabledReason ? true : undefined}
      aria-describedby={disabledReason ? 'quiz-start-reason' : undefined}
      disabled={start.isPending}
      aria-busy={start.isPending || undefined}
      className="self-start"
    >
      {start.isPending ? <Spinner /> : <Icon icon={PlayIcon} />}
      {start.isPending ? (offlinePrep ? t('quizzes.detail.preparing') : t('quizzes.detail.starting')) : label}
    </Button>
  );

  return (
    <Panel className="flex flex-col gap-4">
      <p className="flex items-start gap-2 text-body-sm text-muted-foreground">
        <Icon icon={InformationCircleIcon} size={18} className="mt-0.5 shrink-0" />
        {offlinePrep ? t('quizzes.detail.prepareHelp') : quiz.allowOffline ? t('quizzes.detail.startHelpWeb') : t('quizzes.detail.onlineOnly')}
      </p>
      {disabledReason ? <Tooltip content={disabledReason}>{button}</Tooltip> : button}
      {disabledReason && (
        <p id="quiz-start-reason" className="text-caption text-muted-foreground">
          {disabledReason}
        </p>
      )}
      {errText && (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive-subtle p-3 text-body-sm text-destructive-subtle-foreground">
          <Icon icon={AlertCircleIcon} size={18} className="mt-0.5 shrink-0" />
          {errText}
        </p>
      )}
    </Panel>
  );
}

function ResultPanel({ quiz, attempt }: { quiz: QuizDto; attempt: QuizAttemptDto }) {
  const { t } = useTranslation();
  const total = attempt.pages.length;
  const answered = attempt.pages.filter((p) => isSlotAnswered(attempt.answers, p.slot)).length;
  const graded = attempt.state === 'finished' && attempt.grade != null;
  const ratio = graded && quiz.maxGrade > 0 ? attempt.grade! / quiz.maxGrade : null;
  const cheer = ratio == null ? null : ratio >= 0.8 ? t('quizzes.result.cheerHigh') : ratio >= 0.5 ? t('quizzes.result.cheerMid') : t('quizzes.result.cheerLow');
  return (
    <Panel aria-labelledby="quiz-result" className="flex flex-col gap-4">
      <PanelHeader id="quiz-result" title={t('quizzes.result.title')} />
      <div className="flex items-center gap-4">
        <span
          aria-hidden="true"
          className={cn(
            'flex size-14 shrink-0 items-center justify-center rounded-2xl',
            graded ? 'bg-success-subtle text-success-subtle-foreground' : 'bg-warning-subtle text-warning-subtle-foreground',
          )}
        >
          <Icon icon={graded ? CheckmarkCircle02Icon : CloudUploadIcon} size={28} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          {graded ? (
            <p className="text-stat tabular-nums">{t('quizzes.result.grade', { grade: formatNumber(attempt.grade!), max: formatNumber(quiz.maxGrade) })}</p>
          ) : (
            <p className="text-body font-semibold">{t('quizzes.result.awaitingGrade')}</p>
          )}
          {cheer && <p className="text-body-sm font-semibold">{cheer}</p>}
        </div>
      </div>
      {graded && (
        <Meter
          value={attempt.grade!}
          max={quiz.maxGrade}
          label={t('quizzes.result.gradeMeter')}
          valueText={t('quizzes.result.grade', { grade: formatNumber(attempt.grade!), max: formatNumber(quiz.maxGrade) })}
        />
      )}
      {total > 0 && <p className="text-body-sm text-muted-foreground">{t('quizzes.result.answeredCount', { answered, count: total })}</p>}
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <Link to={`/courses/${encodeURIComponent(quiz.courseId)}`} className={buttonVariants({ variant: 'primary' })}>
          {t('quizzes.result.backToCourse')}
        </Link>
        <Link to="/quizzes" className={buttonVariants({ variant: 'outline' })}>
          {t('quizzes.result.allQuizzes')}
        </Link>
      </div>
    </Panel>
  );
}

export function QuizPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { isTeacher } = useAuth();
  const { quizId = '' } = useParams();
  const quiz = useQuiz(quizId);
  usePageTitle(quiz.data?.name ?? (quiz.isError ? t('quizzes.detail.notFound') : ''), quiz.data?.courseTitle);

  const setAttempt = (a: QuizAttemptDto) => {
    qc.setQueryData<QuizDto>(qk.quiz(quizId), (q) => (q ? { ...q, attempt: a } : q));
    void qc.invalidateQueries({ queryKey: ['quizzes', 'list'] });
  };

  const back = (
    <Link to="/quizzes" className="inline-flex min-h-11 items-center gap-1.5 self-start text-body-sm font-semibold text-primary hover:underline">
      <Icon icon={ArrowLeft01Icon} size={18} />
      {t('quizzes.detail.back')}
    </Link>
  );

  if (quiz.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-11 w-48" />
        <Skeleton className="h-40 rounded-3xl" />
        <Skeleton className="h-72 rounded-3xl" />
        <LoadingHint />
      </div>
    );
  }
  if (quiz.isError) {
    return (
      <>
        {back}
        <ErrorPanel error={quiz.error} onRetry={() => void quiz.refetch()} />
      </>
    );
  }

  const q = quiz.data;

  // Teachers write quizzes, they don't take them: no player, their results instead.
  if (isTeacher) {
    return (
      <>
        {back}
        <Panel aria-labelledby="quiz-intro" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="quiz-intro" className="text-section">
              {t('quizzes.detail.intro')}
            </h2>
            <OfflineBadge allowOffline={q.allowOffline} />
          </div>
          {q.intro && <div className="prose-moodle" dangerouslySetInnerHTML={{ __html: sanitizeHtml(q.intro) }} />}
          <Meta quiz={q} />
        </Panel>
        <TeacherQuizActions quiz={q} />
        <TeacherQuizResults quiz={q} />
      </>
    );
  }

  const attempt = q.attempt;
  const status = quizStatus(attempt);
  const queued = isFinishQueued(attempt);
  const playable = !!attempt && attempt.state !== 'finished' && !queued && attempt.state !== 'abandoned';

  return (
    <>
      {back}
      {status === 'conflict' && <Banner tone="destructive" icon={AlertCircleIcon} title={t('quizzes.banner.conflict')} />}
      {queued && (
        <Banner tone="warning" icon={CloudUploadIcon} title={t('quizzes.banner.pending')}>
          {t('quizzes.banner.pendingBody')}
        </Banner>
      )}

      <Panel aria-labelledby="quiz-intro" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="quiz-intro" className="text-section">
            {t('quizzes.detail.intro')}
          </h2>
          <span className="flex flex-wrap gap-1.5">
            <QuizStatusChip quiz={q} />
            <OfflineBadge allowOffline={q.allowOffline} />
          </span>
        </div>
        {q.intro && <div className="prose-moodle" dangerouslySetInnerHTML={{ __html: sanitizeHtml(q.intro) }} />}
        <Meta quiz={q} />
      </Panel>

      {!attempt && <StartPanel quiz={q} onStarted={setAttempt} />}
      {playable && <QuizPlayer key={attempt.id} attempt={attempt} onAttempt={setAttempt} />}
      {attempt && (queued || attempt.state === 'finished') && <ResultPanel quiz={q} attempt={attempt} />}
    </>
  );
}
