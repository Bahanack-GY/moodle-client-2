import { useTranslation } from 'react-i18next';
import { AssignmentsIcon, Calendar03Icon, CloudUploadIcon, UserIcon } from '@hugeicons/core-free-icons';
import type { CalendarEventView } from '../../api/types.ts';
import { eventEnd, eventKind, type EventKind } from '../../lib/domain.ts';
import { formatTime } from '../../lib/format.ts';
import { cn, tintFor, TINT_CLASSES } from '../../lib/utils.ts';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { Chip } from '../../components/ui/misc.tsx';

export const KIND_ICON: Record<EventKind, IconSvg> = {
  due: AssignmentsIcon,
  course: Calendar03Icon,
  personal: UserIcon,
};

/** Course tint (identity only) or neutral for personal events. */
export function eventColors(e: CalendarEventView): { bg: string; text: string } {
  if (!e.courseId) return { bg: 'bg-muted', text: 'text-foreground' };
  const tc = TINT_CLASSES[tintFor(e.courseId)];
  return { bg: tc.bg, text: tc.text };
}

/** "08:00–10:00", or "23:59" for a deadline. */
export function eventTimeText(e: CalendarEventView): string {
  const start = formatTime(e.timeStart);
  if (!e.timeDuration) return start;
  return `${start}–${formatTime(eventEnd(e))}`;
}

export function KindIcon({ event, size = 16, className }: { event: CalendarEventView; size?: number; className?: string }) {
  return <Icon icon={KIND_ICON[eventKind(event)]} size={size} className={className} />;
}

export function PendingChip({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Chip tone="warning" icon={CloudUploadIcon} className={className}>
      {t('calendar.pending')}
    </Chip>
  );
}

/** Compact chip in month cells: tint bg + strong ink + type icon + title. */
export function EventChip({ event, onOpen }: { event: CalendarEventView; onOpen: () => void }) {
  const { t } = useTranslation();
  const c = eventColors(event);
  const kind = eventKind(event);
  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      title={`${eventTimeText(event)} · ${event.name}`}
      aria-label={`${t(`calendar.type.${kind}`)}, ${event.name}, ${eventTimeText(event)}`}
      className={cn('flex w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-start text-micro font-semibold', c.bg, 'text-foreground hover:ring-1 hover:ring-border-strong')}
    >
      <Icon icon={KIND_ICON[kind]} size={14} className={cn('shrink-0', c.text)} />
      <span className="truncate">{event.name}</span>
    </button>
  );
}
