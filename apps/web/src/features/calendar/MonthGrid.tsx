/**
 * Month view (spec §5.8): ARIA grid, weeks start Monday, roving tabindex.
 * Arrows move by day/week, Home/End to week start/end, PageUp/PageDown by
 * month, Enter/Space opens the day's events.
 */
import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { CalendarEventView } from '../../api/types.ts';
import { formatLongDate, locale } from '../../lib/format.ts';
import { cn, tintFor, TINT_CLASSES } from '../../lib/utils.ts';
import { addDays, addMonths, dayKey, monthWeeks, sameDay, sameMonth, startOfWeek } from './dates.ts';
import { EventChip } from './event-bits.tsx';

export function MonthGrid({
  month,
  focusDate,
  onFocusDate,
  eventsByDay,
  onOpenDay,
  onOpenEvent,
  autoFocus,
}: {
  month: Date;
  focusDate: Date;
  onFocusDate: (d: Date) => void;
  eventsByDay: Map<string, CalendarEventView[]>;
  onOpenDay: (d: Date) => void;
  onOpenEvent: (e: CalendarEventView) => void;
  /** Move DOM focus to `focusDate` after it changes (keyboard navigation). */
  autoFocus: boolean;
}) {
  const { t } = useTranslation();
  const weeks = useMemo(() => monthWeeks(month), [month]);
  const cellRefs = useRef(new Map<string, HTMLDivElement>());
  const today = new Date();

  const weekdayNames = useMemo(() => {
    const monday = startOfWeek(new Date(2026, 0, 5));
    const short = new Intl.DateTimeFormat(locale(), { weekday: 'short' });
    const long = new Intl.DateTimeFormat(locale(), { weekday: 'long' });
    return Array.from({ length: 7 }, (_, i) => ({ short: short.format(addDays(monday, i)), long: long.format(addDays(monday, i)) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  useEffect(() => {
    if (!autoFocus) return;
    cellRefs.current.get(dayKey(focusDate))?.focus();
  }, [focusDate, autoFocus, month]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, d: Date) => {
    let next: Date | null = null;
    switch (e.key) {
      case 'ArrowRight':
        next = addDays(d, 1);
        break;
      case 'ArrowLeft':
        next = addDays(d, -1);
        break;
      case 'ArrowDown':
        next = addDays(d, 7);
        break;
      case 'ArrowUp':
        next = addDays(d, -7);
        break;
      case 'Home':
        next = startOfWeek(d);
        break;
      case 'End':
        next = addDays(startOfWeek(d), 6);
        break;
      case 'PageDown':
        next = addMonths(d, 1);
        break;
      case 'PageUp':
        next = addMonths(d, -1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        onOpenDay(d);
        return;
      default:
        return;
    }
    e.preventDefault();
    onFocusDate(next);
  };

  return (
    <div role="grid" aria-label={t('calendar.gridLabel', { month: new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(month) })} className="flex flex-col gap-1">
      <div role="row" className="grid grid-cols-7 gap-1">
        {weekdayNames.map((w) => (
          <div key={w.long} role="columnheader" aria-label={w.long} className="px-1 py-2 text-center text-caption font-semibold text-muted-foreground">
            {w.short}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div role="row" key={dayKey(week[0]!)} className="grid grid-cols-7 gap-1">
          {week.map((d) => {
            const key = dayKey(d);
            const events = eventsByDay.get(key) ?? [];
            const isToday = sameDay(d, today);
            const inMonth = sameMonth(d, month);
            const focused = sameDay(d, focusDate);
            const shown = events.slice(0, 2);
            const extra = events.length - shown.length;
            const dateLabel = formatLongDate(d);
            return (
              <div
                key={key}
                role="gridcell"
                ref={(el) => {
                  if (el) cellRefs.current.set(key, el);
                  else cellRefs.current.delete(key);
                }}
                tabIndex={focused ? 0 : -1}
                aria-selected={focused}
                aria-current={isToday ? 'date' : undefined}
                aria-label={events.length ? t('calendar.cellLabel', { date: dateLabel, count: events.length }) : t('calendar.cellLabelNone', { date: dateLabel })}
                onClick={() => {
                  onFocusDate(d);
                  onOpenDay(d);
                }}
                onKeyDown={(e) => onKeyDown(e, d)}
                className={cn(
                  'flex min-h-16 min-w-0 cursor-pointer flex-col gap-1 rounded-lg border border-border p-1 text-start outline-none md:min-h-28 md:p-1.5',
                  inMonth ? 'bg-card' : 'bg-muted text-muted-foreground',
                  isToday && 'ring-2 ring-primary',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring hover:border-border-strong',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-flex size-7 shrink-0 items-center justify-center self-center rounded-full text-caption font-bold tabular-nums md:self-start',
                    isToday && 'bg-primary text-primary-foreground',
                  )}
                >
                  {d.getDate()}
                </span>
                {/* md+: chips; phones: coloured dots (the count is in the cell's label) */}
                <span aria-hidden="true" className="flex flex-wrap justify-center gap-0.5 md:hidden">
                  {events.slice(0, 3).map((ev) => (
                    <span key={ev.id} className={cn('size-1.5 rounded-full', ev.courseId ? TINT_CLASSES[tintFor(ev.courseId)].fill : 'bg-foreground')} />
                  ))}
                </span>
                <span className="hidden min-w-0 flex-col gap-0.5 md:flex">
                  {shown.map((ev) => (
                    <EventChip key={ev.id} event={ev} onOpen={() => onOpenEvent(ev)} />
                  ))}
                  {extra > 0 && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onFocusDate(d);
                        onOpenDay(d);
                      }}
                      aria-label={t('calendar.moreLabel', { count: extra, date: dateLabel })}
                      className="rounded-md px-1.5 py-0.5 text-start text-micro font-bold text-primary hover:underline"
                    >
                      {t('calendar.more', { count: extra })}
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
