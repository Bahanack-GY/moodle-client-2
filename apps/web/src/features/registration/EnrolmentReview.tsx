/**
 * Teachers (ADR-013): pending enrolment requests of one course, on the course
 * page ("Demandes d'inscription" tab). Accept enrols the student in Moodle;
 * refuse takes an optional reason the student sees. Online only.
 * ADR-014: the course's enrolment period sits on top, with a link to the
 * Demandes page (every course, bulk actions, history).
 */
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { EnrolmentRequestDto } from '@mc/types';
import { ArrowRight01Icon, Cancel01Icon, Edit02Icon, MailSend01Icon, Tick02Icon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk, useEnrolmentReview, useEnrolmentWindow } from '../../api/queries.ts';
import { Button } from '../../components/ui/button.tsx';
import { TextArea } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Avatar, Panel, PanelHeader, Skeleton } from '../../components/ui/misc.tsx';
import { Dialog, DialogContent, DialogFooter, Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, OfflineBanner } from '../../components/ui/states.tsx';
import { formatLongDate, formatTime } from '../../lib/format.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { AdminError } from '../admin/shared.tsx';
import { WindowDialog, WindowStatusChip, windowText } from './EnrolmentWindow.tsx';

/** Pending requests for this course (the tab label shows the count). */
export function useCourseRequests(moodleCourseId: number | null | undefined, canEdit: boolean) {
  const { online } = useSync();
  return useEnrolmentReview(moodleCourseId, !!moodleCourseId && canEdit && online);
}

function RejectDialog({ request, onClose }: { request: EnrolmentRequestDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const reject = useMutation({
    mutationFn: () => endpoints.enrolmentRequests.reject(request!.id, reason.trim() || undefined),
    onSuccess: async () => {
      toast.success(t('registration.review.rejected', { name: request!.requester.name }));
      await qc.invalidateQueries({ queryKey: qk.registrationAll });
      onClose();
      setReason('');
    },
  });
  return (
    <Dialog
      open={!!request}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          reject.reset();
        }
      }}
    >
      {request && (
        <DialogContent title={t('registration.review.rejectTitle', { name: request.requester.name })} description={t('registration.review.rejectBody')}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              reject.mutate();
            }}
          >
            <AdminError error={reject.error} />
            <TextArea
              label={t('registration.review.reasonLabel')}
              description={t('registration.review.reasonHelp')}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              className="min-h-24"
            />
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="destructive" disabled={reject.isPending} aria-busy={reject.isPending || undefined}>
                {reject.isPending && <Spinner size={18} />}
                {t('registration.review.rejectConfirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}

function RequestRow({ r, blocked, onReject }: { r: EnrolmentRequestDto; blocked: string | null; onReject: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const approve = useMutation({
    mutationFn: () => endpoints.enrolmentRequests.approve(r.id),
    onSuccess: async () => {
      toast.success(t('registration.review.approved', { name: r.requester.name }));
      await qc.invalidateQueries({ queryKey: qk.registrationAll });
    },
  });
  const wrap = (node: React.ReactElement) => (blocked ? <Tooltip content={blocked}>{node}</Tooltip> : node);
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start gap-3">
        <Avatar name={r.requester.name} size={44} />
        <div className="flex min-w-0 flex-1 basis-48 flex-col">
          <span className="text-body font-bold">{r.requester.name}</span>
          <span className="text-caption text-muted-foreground">
            {r.requester.username} · {t('registration.review.requestedOn', { date: formatLongDate(r.createdAt, true), time: formatTime(r.createdAt) })}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {wrap(
            <Button
              size="sm"
              aria-label={t('registration.review.approveLabel', { name: r.requester.name })}
              aria-disabled={blocked ? true : undefined}
              disabled={approve.isPending}
              aria-busy={approve.isPending || undefined}
              onClick={blocked ? undefined : () => approve.mutate()}
            >
              {approve.isPending ? <Spinner size={18} /> : <Icon icon={Tick02Icon} size={18} />}
              {t('registration.review.approve')}
            </Button>,
          )}
          {wrap(
            <Button
              size="sm"
              variant="outline-destructive"
              aria-label={t('registration.review.rejectLabel', { name: r.requester.name })}
              aria-disabled={blocked ? true : undefined}
              disabled={approve.isPending}
              onClick={blocked ? undefined : onReject}
            >
              <Icon icon={Cancel01Icon} size={18} />
              {t('registration.review.reject')}
            </Button>,
          )}
        </div>
      </div>
      {r.message && (
        <figure className="rounded-xl bg-muted p-3 text-body-sm sm:ms-14">
          <figcaption className="mb-1 text-caption font-semibold text-muted-foreground">{t('registration.review.message')}</figcaption>
          <blockquote className="whitespace-pre-line">{r.message}</blockquote>
        </figure>
      )}
      <AdminError error={approve.error} />
    </li>
  );
}

/** The course's enrolment period (ADR-014) + "Modifier la période" + link to the Demandes page. */
function CourseWindowBar({ moodleCourseId, courseName, online }: { moodleCourseId: number; courseName: string; online: boolean }) {
  const { t } = useTranslation();
  const w = useEnrolmentWindow(moodleCourseId, online);
  const [editing, setEditing] = useState(false);
  return (
    <Panel aria-labelledby="course-window-title" className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="course-window-title" className="text-subsection font-bold">
            {t('registration.window.title')}
          </h2>
          {w.data && <WindowStatusChip status={w.data.status} />}
        </div>
        {w.isPending && online ? (
          <Skeleton className="h-5 w-56" />
        ) : w.data ? (
          <p className="text-body-sm text-muted-foreground">{windowText(t, w.data)}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {w.data && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)} disabled={!online}>
            <Icon icon={Edit02Icon} size={18} />
            {t('registration.window.edit')}
          </Button>
        )}
        <Button variant="ghost" size="sm" asChild>
          <Link to={`/demandes?course=${moodleCourseId}`}>
            {t('registration.demandes.openPage')}
            <Icon icon={ArrowRight01Icon} size={18} />
          </Link>
        </Button>
      </div>
      <WindowDialog course={editing ? { moodleCourseId, name: courseName } : null} window={editing ? (w.data ?? null) : null} onClose={() => setEditing(false)} />
    </Panel>
  );
}

export function EnrolmentReviewPanel({ moodleCourseId, courseName = '' }: { moodleCourseId: number; courseName?: string }) {
  const { online } = useSync();
  return (
    <div className="flex flex-col gap-4">
      <CourseWindowBar moodleCourseId={moodleCourseId} courseName={courseName} online={online} />
      <PendingRequests moodleCourseId={moodleCourseId} online={online} />
    </div>
  );
}

function PendingRequests({ moodleCourseId, online }: { moodleCourseId: number; online: boolean }) {
  const { t } = useTranslation();
  const q = useEnrolmentReview(moodleCourseId, online);
  const [rejecting, setRejecting] = useState<EnrolmentRequestDto | null>(null);
  const blocked = online ? null : t('common.unavailableOffline');

  if (!online && !q.data) return <OfflineBanner>{t('common.unavailableOffline')}</OfflineBanner>;
  if (q.isPending) return <Skeleton className="h-40 rounded-3xl" />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0) {
    return (
      <Panel>
        <EmptyState icon={MailSend01Icon} title={t('registration.review.empty')} body={t('registration.review.emptyBody')} />
      </Panel>
    );
  }
  return (
    <Panel aria-labelledby="review-title">
      <PanelHeader id="review-title" title={t('registration.review.title')} />
      <p className="-mt-2 mb-4 text-body-sm text-muted-foreground">{t('registration.review.intro')}</p>
      <ul aria-label={t('registration.review.listLabel')} className="flex flex-col divide-y divide-border">
        {q.data.map((r) => (
          <RequestRow key={r.id} r={r} blocked={blocked} onReject={() => setRejecting(r)} />
        ))}
      </ul>
      <RejectDialog request={rejecting} onClose={() => setRejecting(null)} />
    </Panel>
  );
}
