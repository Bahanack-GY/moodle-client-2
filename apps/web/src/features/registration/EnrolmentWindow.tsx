/**
 * Enrolment periods (ADR-014): when a course accepts enrolment requests.
 * Shared by the Demandes page, the course page's requests tab and the
 * catalogue. Teachers of the course and admins edit it; students only see
 * its state.
 */
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { TFunction } from 'i18next';
import type { EnrolmentWindowDto, EnrolmentWindowStateDto, EnrolmentWindowStatus } from '@mc/types';
import { Calendar03Icon, Cancel01Icon, CheckmarkCircle02Icon, Clock01Icon, LockIcon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Button } from '../../components/ui/button.tsx';
import { TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner, type IconSvg } from '../../components/ui/icon.tsx';
import { Chip, Switch, type ChipTone } from '../../components/ui/misc.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/overlay.tsx';
import { formatMediumDate, formatTime } from '../../lib/format.ts';
import { AdminError } from '../admin/shared.tsx';
import { fromLocalInput, toLocalInput } from '../authoring/quiz-draft.ts';

const STATUS_LOOK: Record<EnrolmentWindowStatus, { tone: ChipTone; icon: IconSvg }> = {
  OPEN: { tone: 'success', icon: CheckmarkCircle02Icon },
  SCHEDULED: { tone: 'info', icon: Clock01Icon },
  ENDED: { tone: 'neutral', icon: Cancel01Icon },
  CLOSED: { tone: 'warning', icon: LockIcon },
};

/** "16 déc. 2026 à 08:00" */
export function windowDate(t: TFunction, iso: string): string {
  return t('registration.window.dateTime', { date: formatMediumDate(iso), time: formatTime(iso) });
}

/** One line a student or a teacher understands: "Inscriptions ouvertes jusqu’au …", "Ouvrent le …", "Fermées". */
export function windowText(t: TFunction, w: EnrolmentWindowStateDto): string {
  switch (w.status) {
    case 'OPEN':
      return w.closesAt ? t('registration.window.openUntil', { date: windowDate(t, w.closesAt) }) : t('registration.window.open');
    case 'SCHEDULED':
      return t('registration.window.opensOn', { date: windowDate(t, w.opensAt!) });
    case 'ENDED':
      return w.closesAt ? t('registration.window.ended', { date: windowDate(t, w.closesAt) }) : t('registration.window.closed');
    default:
      return t('registration.window.closed');
  }
}

export function WindowStatusChip({ status, className }: { status: EnrolmentWindowStatus; className?: string }) {
  const { t } = useTranslation();
  const look = STATUS_LOOK[status];
  return (
    <Chip tone={look.tone} icon={look.icon} className={className}>
      {t(`registration.window.status.${status}`)}
    </Chip>
  );
}

/** Chip + sentence, compact (lists, course tab, catalogue card). */
export function WindowLine({ window: w, className }: { window: EnrolmentWindowStateDto; className?: string }) {
  const { t } = useTranslation();
  const look = STATUS_LOOK[w.status];
  return (
    <p className={className ?? 'flex items-center gap-1.5 text-caption text-muted-foreground'}>
      <Icon icon={w.status === 'OPEN' ? Calendar03Icon : look.icon} size={16} className="shrink-0" />
      <span>{windowText(t, w)}</span>
    </p>
  );
}

/**
 * Edit dialog: "accept requests" switch + optional opening / closing date-times.
 * Closing the period never touches the requests already sent.
 */
export function WindowDialog({
  course,
  window: w,
  onClose,
}: {
  course: { moodleCourseId: number; name: string } | null;
  window: EnrolmentWindowDto | null;
  onClose: () => void;
}) {
  const open = !!course && !!w;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {open && <WindowForm key={`${course.moodleCourseId}-${w.updatedAt ?? ''}`} course={course} window={w} onClose={onClose} />}
    </Dialog>
  );
}

function WindowForm({ course, window: w, onClose }: { course: { moodleCourseId: number; name: string }; window: EnrolmentWindowDto; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const switchId = useId();
  const [enabled, setEnabled] = useState(w.open);
  const [opensAt, setOpensAt] = useState(toLocalInput(w.opensAt));
  const [closesAt, setClosesAt] = useState(toLocalInput(w.closesAt));
  const [tried, setTried] = useState(false);
  const opensIso = fromLocalInput(opensAt);
  const closesIso = fromLocalInput(closesAt);
  const orderError = opensIso && closesIso && Date.parse(closesIso) <= Date.parse(opensIso) ? t('registration.window.orderError') : null;

  const save = useMutation({
    mutationFn: () => endpoints.enrolmentWindows.update(course.moodleCourseId, { open: enabled, opensAt: opensIso, closesAt: closesIso }),
    onSuccess: async (saved) => {
      qc.setQueryData(qk.enrolmentWindow(course.moodleCourseId), saved);
      toast.success(t('registration.window.saved', { course: course.name }));
      onClose();
      await Promise.all([qc.invalidateQueries({ queryKey: qk.enrolmentWindows }), qc.invalidateQueries({ queryKey: qk.catalogue })]);
    },
  });

  return (
    <DialogContent title={t('registration.window.dialogTitle', { course: course.name })} description={t('registration.window.dialogBody')}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setTried(true);
          if (!orderError) save.mutate();
        }}
      >
        <AdminError error={save.error} />
        <Switch id={switchId} label={t('registration.window.accept')} description={t('registration.window.acceptHelp')} checked={enabled} onCheckedChange={setEnabled} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('registration.window.opensAt')}
            type="datetime-local"
            value={opensAt}
            onChange={(e) => setOpensAt(e.target.value)}
            description={t('registration.window.opensAtHelp')}
          />
          <TextField
            label={t('registration.window.closesAt')}
            type="datetime-local"
            value={closesAt}
            onChange={(e) => setClosesAt(e.target.value)}
            description={t('registration.window.closesAtHelp')}
            error={tried ? orderError : null}
          />
        </div>
        <p className="flex items-start gap-2 rounded-lg bg-info-subtle p-3 text-body-sm text-info-subtle-foreground">
          <Icon icon={Clock01Icon} size={18} className="mt-px shrink-0" />
          <span>{t('registration.window.pendingNote')}</span>
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={save.isPending} aria-busy={save.isPending || undefined}>
            {save.isPending && <Spinner size={18} />}
            {save.isPending ? t('registration.window.saving') : t('registration.window.save')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
