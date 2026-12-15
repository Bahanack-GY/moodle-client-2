/** Create / edit a personal event (CalendarEventInput). */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CalendarEventView } from '../../api/types.ts';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { errorMessage } from '../../api/errors.ts';
import { Button } from '../../components/ui/button.tsx';
import { SelectField, TextArea, TextField } from '../../components/ui/field.tsx';
import { Spinner } from '../../components/ui/icon.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/overlay.tsx';
import { dayKey, fromDayKey, timeKey } from './dates.ts';

const DURATIONS = [0, 30, 60, 90, 120, 180] as const;

export function EventFormDialog({
  open,
  onOpenChange,
  event,
  defaultDate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Editing when set. */
  event?: CalendarEventView | null;
  defaultDate: Date;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [duration, setDuration] = useState(60);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{ name?: string; date?: string; time?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError(null);
    if (event) {
      const s = new Date(event.timeStart);
      setName(event.name);
      setDate(dayKey(s));
      setTime(timeKey(s));
      const mins = Math.round(event.timeDuration / 60);
      setDuration(DURATIONS.includes(mins as (typeof DURATIONS)[number]) ? mins : 60);
      setNotes(event.description ? event.description.replace(/<[^>]+>/g, '') : '');
    } else {
      setName('');
      setDate(dayKey(defaultDate));
      setTime('09:00');
      setDuration(60);
      setNotes('');
    }
  }, [open, event, defaultDate]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = t('calendar.form.nameRequired');
    if (!date) next.date = t('calendar.form.dateRequired');
    if (!time) next.time = t('calendar.form.timeRequired');
    setErrors(next);
    if (next.name) return nameRef.current?.focus();
    if (next.date) return dateRef.current?.focus();
    if (next.time) return timeRef.current?.focus();
    const [h, m] = time.split(':').map(Number);
    const start = fromDayKey(date);
    start.setHours(h ?? 0, m ?? 0, 0, 0);
    const body = { name: name.trim(), description: notes.trim() || undefined, timeStart: start.toISOString(), timeDuration: duration * 60 };
    setBusy(true);
    setFormError(null);
    try {
      if (event) await endpoints.updateEvent(event.id, body);
      else await endpoints.createEvent(body);
      await qc.invalidateQueries({ queryKey: qk.eventsAll });
      toast.success(event ? t('calendar.form.updated') : t('calendar.form.created'));
      onOpenChange(false);
    } catch (err) {
      setFormError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={event ? t('calendar.form.editTitle') : t('calendar.form.createTitle')}
        description={t('calendar.form.description')}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          nameRef.current?.focus();
        }}
      >
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          {formError && (
            <p role="alert" className="rounded-lg bg-destructive-subtle p-3 text-body-sm text-destructive-subtle-foreground">
              {formError}
            </p>
          )}
          <TextField ref={nameRef} label={t('calendar.form.name')} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} required readOnly={busy} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField ref={dateRef} type="date" label={t('calendar.form.date')} value={date} onChange={(e) => setDate(e.target.value)} error={errors.date} required readOnly={busy} />
            <TextField ref={timeRef} type="time" label={t('calendar.form.time')} value={time} onChange={(e) => setTime(e.target.value)} error={errors.time} required readOnly={busy} />
          </div>
          <SelectField label={t('calendar.form.duration')} value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))} disabled={busy}>
            {DURATIONS.map((d) => (
              <option key={d} value={d}>
                {t(`calendar.form.durations.d${d}`)}
              </option>
            ))}
          </SelectField>
          <TextArea
            label={`${t('calendar.form.notes')} ${t('calendar.form.optional')}`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="min-h-24"
            readOnly={busy}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
              {busy && <Spinner size={18} />}
              {busy ? t('calendar.form.saving') : t('calendar.form.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
