/** Agenda list, week view and the event row they share (spec §5.8). */
import { useTranslation } from 'react-i18next';
import { CloudUploadIcon } from '@hugeicons/core-free-icons';
import { Icon } from '../../components/ui/icon.tsx';
import type { CalendarEventView } from '../../api/types.ts';
import { eventKind } from '../../lib/domain.ts';
import { formatLongDate } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';
import { addDays, dayKey, fromDayKey, sameDay } from './dates.ts';
import { eventColors, eventTimeText, KindIcon, PendingChip } from './event-bits.tsx';

export function EventRow({ event, onOpen, compact }: { event: CalendarEventView; onOpen: () => void; compact?: boolean }) {
  const { t } = useTranslation();
  const c = eventColors(event);
  const kind = eventKind(event);
  if (compact) {
    // Week columns are narrow: stacked text, tint as a left bar, icon inline.
    return (
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          'flex w-full min-w-0 flex-col gap-0.5 rounded-lg p-2 text-start hover:ring-1 hover:ring-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          c.bg,
        )}
      >
        <span className="flex items-center gap-1 text-micro font-semibold text-foreground tabular-nums">
          <KindIcon event={event} size={14} className={cn('shrink-0', c.text)} />
          {eventTimeText(event)}
        </span>
        <span className="line-clamp-3 text-caption font-bold text-foreground">{event.name}</span>
        <span className="truncate text-micro text-muted-foreground">
          {t(`calendar.type.${kind}`)}
          {event.courseShortName ? ` · ${event.courseShortName}` : ''}
        </span>
        {event.sync === 'pending' && (
          <span className="mt-0.5 flex items-start gap-1 text-micro font-bold text-warning">
            <Icon icon={CloudUploadIcon} size={14} className="mt-px shrink-0" />
            {t('calendar.pending')}
          </span>
        )}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl p-2.5 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="hidden w-24 shrink-0 text-caption font-semibold text-muted-foreground tabular-nums sm:block">{eventTimeText(event)}</span>
      <span aria-hidden="true" className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', c.bg)}>
        <KindIcon event={event} size={18} className={c.text} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body-sm font-bold">{event.name}</span>
        <span className="truncate text-caption text-muted-foreground">
          <span className="sm:hidden">{`${eventTimeText(event)} · `}</span>
          {t(`calendar.type.${kind}`)}
          {event.courseShortName ? ` · ${event.courseShortName}` : ''}
        </span>
      </span>
      {event.sync === 'pending' && <PendingChip className="hidden shrink-0 sm:inline-flex" />}
    </button>
  );
}

/** Agenda: one sticky header per day that has events. */
export function AgendaList({ eventsByDay, onOpenEvent }: { eventsByDay: Map<string, CalendarEventView[]>; onOpenEvent: (e: CalendarEventView) => void }) {
  const { t } = useTranslation();
  const days = [...eventsByDay.keys()].sort();
  const today = new Date();
  return (
    <div className="flex flex-col">
      {days.map((k) => {
        const d = fromDayKey(k);
        const isToday = sameDay(d, today);
        return (
          <section key={k} aria-labelledby={`agenda-${k}`} className="flex flex-col">
            <h3
              id={`agenda-${k}`}
              className="sticky top-14 z-10 -mx-1 flex items-center gap-2 bg-card px-1 py-2 text-body-sm font-bold md:top-0"
            >
              <span className="inline-block first-letter:uppercase">{formatLongDate(d)}</span>
              {isToday && <span className="rounded-full bg-primary px-2 py-0.5 text-micro text-primary-foreground normal-case">{t('calendar.today')}</span>}
            </h3>
            <ul className="flex flex-col gap-1 pb-3">
              {eventsByDay.get(k)!.map((ev) => (
                <li key={ev.id}>
                  <EventRow event={ev} onOpen={() => onOpenEvent(ev)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function WeekView({
  weekStart,
  eventsByDay,
  onOpenEvent,
}: {
  weekStart: Date;
  eventsByDay: Map<string, CalendarEventView[]>;
  onOpenEvent: (e: CalendarEventView) => void;
}) {
  const { t } = useTranslation();
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  return (
    <ol className="grid grid-cols-1 gap-2 md:grid-cols-7">
      {days.map((d) => {
        const events = eventsByDay.get(dayKey(d)) ?? [];
        const isToday = sameDay(d, today);
        return (
          <li
            key={dayKey(d)}
            aria-labelledby={`week-${dayKey(d)}`}
            className={cn('flex min-w-0 flex-col gap-1 rounded-lg border border-border p-2 md:min-h-64', isToday && 'ring-2 ring-primary')}
          >
            <h3 id={`week-${dayKey(d)}`} className="flex items-center gap-2 text-caption font-bold md:flex-col md:items-start md:gap-0.5">
              <span aria-hidden="true" className="text-muted-foreground">
                {formatLongDate(d).split(' ')[0]}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex size-8 items-center justify-center rounded-full text-body-sm tabular-nums',
                  isToday && 'bg-primary text-primary-foreground',
                )}
              >
                {d.getDate()}
              </span>
              <span className="sr-only">{formatLongDate(d)}</span>
            </h3>
            {events.length === 0 ? (
              <p className="text-caption text-muted-foreground md:sr-only">{t('calendar.noEventsDay')}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {events.map((ev) => (
                  <li key={ev.id}>
                    <EventRow event={ev} onOpen={() => onOpenEvent(ev)} compact />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}
