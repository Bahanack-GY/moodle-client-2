/** Event detail: side panel on desktop, bottom sheet on phone (spec §5.8). */
import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog as RDialog } from 'radix-ui';
import { toast } from 'sonner';
import { ArrowRight01Icon, CalendarAdd01Icon, Delete02Icon, TaskEdit01Icon } from '@hugeicons/core-free-icons';
import type { CalendarEventView } from '../../api/types.ts';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { errorMessage } from '../../api/errors.ts';
import { eventKind } from '../../lib/domain.ts';
import { formatLongDate } from '../../lib/format.ts';
import { sanitizeHtml } from '../../lib/sanitize.ts';
import { cn } from '../../lib/utils.ts';
import { Button, buttonVariants } from '../../components/ui/button.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Chip } from '../../components/ui/misc.tsx';
import { ConfirmDialog, SheetContent } from '../../components/ui/overlay.tsx';
import { eventColors, eventTimeText, KIND_ICON, PendingChip } from './event-bits.tsx';
import { EventRow } from './EventViews.tsx';

export function EventDetailSheet({
  event,
  onClose,
  onEdit,
  desktop,
}: {
  event: CalendarEventView | null;
  onClose: () => void;
  onEdit: (e: CalendarEventView) => void;
  desktop: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!event) return;
    setBusy(true);
    try {
      await endpoints.deleteEvent(event.id);
      await qc.invalidateQueries({ queryKey: qk.eventsAll });
      toast.success(t('calendar.detail.deleted'));
      setConfirm(false);
      onClose();
    } catch (e) {
      toast.error(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const kind = event ? eventKind(event) : 'course';
  const colors = event ? eventColors(event) : { bg: '', text: '' };
  return (
    <>
      <RDialog.Root open={!!event} onOpenChange={(o) => !o && onClose()}>
        {event && (
          <SheetContent title={t('calendar.detail.title')} side={desktop ? 'right' : 'bottom'}>
            <div className="flex flex-col gap-4">
              <div className="flex items-start gap-3">
                <span aria-hidden="true" className={cn('flex size-11 shrink-0 items-center justify-center rounded-lg', colors.bg)}>
                  <Icon icon={KIND_ICON[kind]} className={colors.text} />
                </span>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <h3 className="text-subsection">{event.name}</h3>
                  <div className="flex flex-wrap gap-1.5">
                    <Chip tone="neutral" icon={KIND_ICON[kind]}>
                      {t(`calendar.type.${kind}`)}
                    </Chip>
                    {event.sync === 'pending' && <PendingChip />}
                  </div>
                </div>
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-body-sm">
                <dt className="font-semibold text-muted-foreground">{t('calendar.detail.when')}</dt>
                <dd>
                  <span className="inline-block first-letter:uppercase">{formatLongDate(event.timeStart, true)}</span>, {eventTimeText(event)}
                </dd>
                {(event.courseShortName || event.courseId) && (
                  <>
                    <dt className="font-semibold text-muted-foreground">{t('calendar.detail.course')}</dt>
                    <dd>{event.courseShortName ?? event.courseId}</dd>
                  </>
                )}
              </dl>
              {event.description && (
                <div className="flex flex-col gap-1">
                  <h4 className="text-caption font-semibold text-muted-foreground">{t('calendar.detail.description')}</h4>
                  <div className="prose-moodle" dangerouslySetInnerHTML={{ __html: sanitizeHtml(event.description) }} />
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {kind === 'due' && event.assignmentId && (
                  <Link to={`/assignments/${event.assignmentId}`} className={buttonVariants({ variant: 'primary' })}>
                    {t('calendar.detail.openAssignment')}
                    <Icon icon={ArrowRight01Icon} size={18} />
                  </Link>
                )}
                {event.editable && (
                  <>
                    <Button variant="secondary" onClick={() => onEdit(event)}>
                      <Icon icon={TaskEdit01Icon} size={18} />
                      {t('calendar.detail.edit')}
                    </Button>
                    <Button variant="outline-destructive" onClick={() => setConfirm(true)}>
                      <Icon icon={Delete02Icon} size={18} />
                      {t('calendar.detail.delete')}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </SheetContent>
        )}
      </RDialog.Root>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('calendar.detail.deleteTitle')}
        description={event ? t('calendar.detail.deleteBody', { name: event.name }) : undefined}
        confirmLabel={t('calendar.detail.delete')}
        destructive
        busy={busy}
        onConfirm={() => void remove()}
      />
    </>
  );
}

/** All events of one day (Enter on a month cell, or "+2 autres"). */
export function DayEventsSheet({
  day,
  events,
  onClose,
  onOpenEvent,
  onCreate,
  canCreate,
  desktop,
}: {
  day: Date | null;
  events: CalendarEventView[];
  onClose: () => void;
  onOpenEvent: (e: CalendarEventView) => void;
  /** Opens the new-event form pre-filled with this day. */
  onCreate: (day: Date) => void;
  /** False on the web while offline (personal events need the network there). */
  canCreate: boolean;
  desktop: boolean;
}) {
  const { t } = useTranslation();
  return (
    <RDialog.Root open={!!day} onOpenChange={(o) => !o && onClose()}>
      {day && (
        <SheetContent title={t('calendar.dayEvents', { date: formatLongDate(day) })} side={desktop ? 'right' : 'bottom'}>
          {canCreate ? (
            <Button onClick={() => onCreate(day)} className="self-start">
              <Icon icon={CalendarAdd01Icon} size={18} />
              {t('calendar.addOnDay')}
            </Button>
          ) : (
            <p className="text-body-sm text-muted-foreground">{t('common.unavailableOffline')}</p>
          )}
          {events.length === 0 ? (
            <p className="text-body-sm text-muted-foreground">{t('calendar.noEventsDay')}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {events.map((ev) => (
                <li key={ev.id}>
                  <EventRow event={ev} onOpen={() => onOpenEvent(ev)} />
                </li>
              ))}
            </ul>
          )}
        </SheetContent>
      )}
    </RDialog.Root>
  );
}
