import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { QuizAttemptDto, QuizDto } from '@mc/types';
import {
  AlertCircleIcon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  CloudUploadIcon,
  Quiz01Icon,
  TaskEdit01Icon,
  Wifi01Icon,
  WifiOff01Icon,
} from '@hugeicons/core-free-icons';
import { Chip, type ChipTone } from '../../components/ui/misc.tsx';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { getCapabilities } from '../../runtime.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { formatNumber } from '../../lib/format.ts';

export type QuizStatus = 'notStarted' | 'inProgress' | 'pending' | 'finished' | 'conflict';

/** Where the user's attempt stands (list chip + page state). */
export function quizStatus(attempt: QuizAttemptDto | null | undefined): QuizStatus {
  if (!attempt) return 'notStarted';
  if (attempt.sync === 'conflict') return 'conflict';
  if (attempt.state === 'finished') return 'finished';
  if (attempt.finishRequested || attempt.sync === 'pending') return 'pending';
  return 'inProgress';
}

/** The attempt was submitted by the student but Moodle hasn't received it yet. */
export function isFinishQueued(attempt: QuizAttemptDto | null | undefined): boolean {
  return !!attempt && attempt.finishRequested && attempt.state !== 'finished' && attempt.sync !== 'conflict';
}

const STYLE: Record<QuizStatus, { tone: ChipTone; icon: IconSvg }> = {
  notStarted: { tone: 'neutral', icon: Clock01Icon },
  inProgress: { tone: 'info', icon: TaskEdit01Icon },
  pending: { tone: 'warning', icon: CloudUploadIcon },
  finished: { tone: 'success', icon: CheckmarkCircle02Icon },
  conflict: { tone: 'destructive', icon: AlertCircleIcon },
};

export function QuizStatusChip({ quiz, className }: { quiz: QuizDto; className?: string }) {
  const { t } = useTranslation();
  const s = quizStatus(quiz.attempt);
  const label =
    s === 'finished' && quiz.attempt?.grade != null
      ? t('quizzes.status.finishedGrade', { grade: formatNumber(quiz.attempt.grade), max: formatNumber(quiz.maxGrade) })
      : t(`quizzes.status.${s}`);
  return (
    <Chip tone={STYLE[s].tone} icon={STYLE[s].icon} className={className}>
      {label}
    </Chip>
  );
}

export function OfflineBadge({ allowOffline, className }: { allowOffline: boolean; className?: string }) {
  const { t } = useTranslation();
  // Offline only exists on the desktop app: in a browser the badge would mean nothing.
  if (!getCapabilities().deviceStorage) return null;
  return allowOffline ? (
    <Chip tone="primary" icon={WifiOff01Icon} className={className}>
      {t('quizzes.offline.possible')}
    </Chip>
  ) : (
    <Chip tone="neutral" icon={Wifi01Icon} className={className}>
      {t('quizzes.offline.onlineOnly')}
    </Chip>
  );
}

/** One quiz row (quiz list page + course "Quiz" tab). */
export function QuizRow({ quiz, showCourse = true }: { quiz: QuizDto; showCourse?: boolean }) {
  const { t } = useTranslation();
  const { isTeacher } = useAuth();
  return (
    <Link
      to={`/quizzes/${quiz.id}`}
      className="grid min-h-16 grid-cols-[auto_1fr] items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-muted sm:grid-cols-[auto_1fr_auto]"
    >
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
        <Icon icon={Quiz01Icon} />
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-body font-semibold break-words">{quiz.name}</span>
        {showCourse && <span className="text-caption text-muted-foreground">{quiz.courseTitle}</span>}
        <span className="flex flex-wrap gap-1.5">
          {/* A teacher never takes the quiz: "Non commencé" would mean nothing. */}
          {!isTeacher && <QuizStatusChip quiz={quiz} />}
          <OfflineBadge allowOffline={quiz.allowOffline} />
        </span>
      </span>
      <Icon icon={ArrowRight01Icon} className="me-2 hidden text-muted-foreground sm:block" />
    </Link>
  );
}
