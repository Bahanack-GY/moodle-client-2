import { useTranslation } from 'react-i18next';
import {
  Alert02Icon,
  AlertCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  CloudUploadIcon,
  FloppyDiskIcon,
  TaskDone01Icon,
} from '@hugeicons/core-free-icons';
import { Chip, type ChipTone } from './ui/misc.tsx';
import type { IconSvg } from './ui/icon.tsx';
import type { SubmissionStatus } from '../api/types.ts';

/** Spec §5.6 status chips: colour + icon + text. */
export const STATUS_STYLE: Record<SubmissionStatus, { tone: ChipTone; icon: IconSvg }> = {
  notSubmitted: { tone: 'neutral', icon: Clock01Icon },
  draft: { tone: 'info', icon: FloppyDiskIcon },
  queued: { tone: 'warning', icon: CloudUploadIcon },
  submitted: { tone: 'success', icon: CheckmarkCircle02Icon },
  graded: { tone: 'primary', icon: TaskDone01Icon },
  overdue: { tone: 'warning', icon: Alert02Icon },
  failed: { tone: 'destructive', icon: AlertCircleIcon },
};

export function StatusChip({ status, className }: { status: SubmissionStatus; className?: string }) {
  const { t } = useTranslation();
  const s = STATUS_STYLE[status];
  return (
    <Chip tone={s.tone} icon={s.icon} className={className}>
      {t(`assignments.status.${status}`)}
    </Chip>
  );
}
