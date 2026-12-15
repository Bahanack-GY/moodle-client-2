/**
 * Calendar (spec §5.8): month / week / list views, course filter, personal
 * events (create / edit / delete), event detail panel.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft01Icon, ArrowRight01Icon, Calendar03Icon, CalendarAdd01Icon } from '@hugeicons/core-free-icons';
import type { CalendarEventView } from '../../api/types.ts';
import { useCourses, useEvents } from '../../api/queries.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SelectField } from '../../components/ui/field.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Panel, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, LoadingHint, OfflineBanner } from '../../components/ui/states.tsx';
import { formatLongDate, formatMonthYear, formatShortDate, formatTime } from '../../lib/format.ts';
import { addDays, addMonths, dayKey, monthWeeks, sameMonth, startOfDay, startOfMonth, startOfWeek } from './dates.ts';
import { MonthGrid } from './MonthGrid.tsx';
import { AgendaList, WeekView } from './EventViews.tsx';
import { DayEventsSheet, EventDetailSheet } from './EventDetail.tsx';
import { EventFormDialog } from './EventForm.tsx';

type ViewMode = 'month' | 'week' | 'list';

function useMediaQuery(query: string): boolean {
  const get = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, [query]);
  return matches;
}

function range(view: ViewMode, cursor: Date): { from: Date; to: Date } {
  if (view === 'week') {
    const from = startOfWeek(cursor);
    return { from, to: addDays(from, 7) };
  }
  if (view === 'month') {
    const weeks = monthWeeks(cursor);
    return { from: weeks[0]![0]!, to: addDays(weeks[weeks.length - 1]![6]!, 1) };
  }
  const from = startOfMonth(cursor);
  return { from, to: new Date(from.getFullYear(), from.getMonth() + 1, 1) };
}

export function CalendarPage() {
  const { t } = useTranslation();
  usePageTitle(t('calendar.title'));
  const desktop = useMediaQuery('(min-width: 768px)');
  const { state: sync, online, client } = useSync();
  const courses = useCourses();

  const [view, setView] = useState<ViewMode>(() => (desktop ? 'month' : 'list'));
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [kbFocus, setKbFocus] = useState(false);
  const [courseFilter, setCourseFilter] = useState('');
  const [openDay, setOpenDay] = useState<Date | null>(null);
  const [openEvent, setOpenEvent] = useState<CalendarEventView | null>(null);
  // `date`: pre-filled day when the form is opened from a day's sheet.
  const [form, setForm] = useState<{ open: boolean; event: CalendarEventView | null; date?: Date }>({ open: false, event: null });

  const { from, to } = useMemo(() => range(view, cursor), [view, cursor]);
  const events = useEvents(from.toISOString(), to.toISOString());

  const filtered = useMemo(
    () =>
      (events.data ?? [])
        .filter((e) => !courseFilter || e.courseId === courseFilter)
        .sort((a, b) => a.timeStart.localeCompare(b.timeStart)),
    [events.data, courseFilter],
  );
  const eventsByDay = useMemo(() => {
    const m = new Map<string, CalendarEventView[]>();
    for (const e of filtered) {
      const k = dayKey(new Date(e.timeStart));
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  }, [filtered]);
  // Agenda only lists the current month's days.
  const listByDay = useMemo(() => {
    if (view !== 'list') return eventsByDay;
    return new Map([...eventsByDay].filter(([k]) => sameMonth(new Date(`${k}T12:00:00`), cursor)));
  }, [view, eventsByDay, cursor]);

  // Keep the selected event in sync with refetched data (after edit).
  useEffect(() => {
    if (openEvent) {
      const fresh = events.data?.find((e) => e.id === openEvent.id);
      if (fresh && fresh !== openEvent) setOpenEvent(fresh);
    }
  }, [events.data, openEvent]);

  const step = (dir: 1 | -1) => {
    setKbFocus(false);
    setCursor((c) => (view === 'week' ? addDays(c, 7 * dir) : addMonths(c, dir)));
  };

  const title =
    view === 'week'
      ? t('calendar.weekOf', { date: formatLongDate(startOfWeek(cursor)).replace(/^\S+\s/, '') })
      : formatMonthYear(cursor);

  // Personal events are written locally on desktop (outbox); web needs the network.
  const canCreate = client === 'desktop' || online;

  const newBtn = canCreate ? (
    <Button onClick={() => setForm({ open: true, event: null })}>
      <Icon icon={CalendarAdd01Icon} size={18} />
      {t('calendar.newEvent')}
    </Button>
  ) : (
    <Tooltip content={t('common.unavailableOffline')}>
      <Button aria-disabled="true" aria-describedby="new-event-offline">
        <Icon icon={CalendarAdd01Icon} size={18} />
        {t('calendar.newEvent')}
        <span id="new-event-offline" className="sr-only">
          {t('common.unavailableOffline')}
        </span>
      </Button>
    </Tooltip>
  );

  const isEmpty = !events.isPending && !events.isError && (view === 'list' ? listByDay.size === 0 : filtered.length === 0);

  return (
    <>
      {sync.phase === 'offline' && (
        <OfflineBanner>
          {sync.lastSyncedAt
            ? t('calendar.savedAt', { date: formatShortDate(sync.lastSyncedAt), time: formatTime(sync.lastSyncedAt) })
            : t('common.offlineBannerNoDate')}
        </OfflineBanner>
      )}

      <Panel className="flex flex-col gap-4">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-1">
            <Button variant="outline" onClick={() => { setKbFocus(false); setCursor(startOfDay(new Date())); }}>
              {t('calendar.today')}
            </Button>
            <Button variant="ghost" size="icon" onClick={() => step(-1)} aria-label={view === 'week' ? t('calendar.prevWeek') : t('calendar.prevMonth')}>
              <Icon icon={ArrowLeft01Icon} />
            </Button>
            <Button variant="ghost" size="icon" onClick={() => step(1)} aria-label={view === 'week' ? t('calendar.nextWeek') : t('calendar.nextMonth')}>
              <Icon icon={ArrowRight01Icon} />
            </Button>
          </div>
          <h2 aria-live="polite" className="order-first w-full min-w-0 text-section first-letter:uppercase sm:order-none sm:w-auto sm:flex-1">
            {title}
          </h2>
          <Segmented<ViewMode>
            label={t('calendar.view.label')}
            value={view}
            onChange={(v) => {
              setKbFocus(false);
              setView(v);
            }}
            options={[
              { value: 'month', label: t('calendar.view.month') },
              { value: 'week', label: t('calendar.view.week') },
              { value: 'list', label: t('calendar.view.list') },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <SelectField
            label={t('calendar.courseFilter')}
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            containerClassName="w-full sm:w-72"
          >
            <option value="">{t('calendar.allCourses')}</option>
            {(courses.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.shortName ? `${c.shortName} — ${c.title}` : c.title}
              </option>
            ))}
          </SelectField>
          {newBtn}
        </div>

        {/* Body */}
        {events.isPending ? (
          <div className="flex flex-col gap-2" aria-hidden="true">
            <Skeleton className="h-8" />
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="grid grid-cols-7 gap-1">
                {Array.from({ length: 7 }, (_, j) => (
                  <Skeleton key={j} className="h-16 md:h-28" />
                ))}
              </div>
            ))}
            <LoadingHint />
          </div>
        ) : events.isError ? (
          <ErrorPanel error={events.error} onRetry={() => void events.refetch()} />
        ) : (
          <>
            {view === 'month' && (
              <MonthGrid
                month={cursor}
                focusDate={cursor}
                onFocusDate={(d) => {
                  setKbFocus(true);
                  setCursor(d);
                }}
                eventsByDay={eventsByDay}
                onOpenDay={setOpenDay}
                onOpenEvent={setOpenEvent}
                autoFocus={kbFocus}
              />
            )}
            {view === 'week' && <WeekView weekStart={startOfWeek(cursor)} eventsByDay={eventsByDay} onOpenEvent={setOpenEvent} />}
            {view === 'list' && !isEmpty && <AgendaList eventsByDay={listByDay} onOpenEvent={setOpenEvent} />}
            {isEmpty && (
              <EmptyState
                icon={Calendar03Icon}
                title={t('calendar.emptyTitle')}
                body={view === 'week' ? t('calendar.emptyWeek') : t('calendar.empty')}
                className={view === 'month' || view === 'week' ? 'py-4' : undefined}
              />
            )}
          </>
        )}
      </Panel>

      <DayEventsSheet
        day={openDay}
        events={openDay ? (eventsByDay.get(dayKey(openDay)) ?? []) : []}
        onClose={() => setOpenDay(null)}
        onOpenEvent={(e) => {
          setOpenDay(null);
          setOpenEvent(e);
        }}
        onCreate={(day) => {
          setOpenDay(null);
          setForm({ open: true, event: null, date: day });
        }}
        canCreate={canCreate}
        desktop={desktop}
      />
      <EventDetailSheet
        event={openEvent}
        onClose={() => setOpenEvent(null)}
        onEdit={(e) => {
          setOpenEvent(null);
          setForm({ open: true, event: e });
        }}
        desktop={desktop}
      />
      <EventFormDialog
        open={form.open}
        onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))}
        event={form.event}
        defaultDate={form.date ?? cursor}
      />
    </>
  );
}
