/**
 * Course catalogue (ADR-013): the visible Moodle courses a student is not in
 * yet, "Demander l'inscription" with an optional message, and the student's
 * requests with their outcome. Online only.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { htmlToPlain, type CatalogueCourseDto, type EnrolmentRequestDto } from '@mc/types';
import { ArrowLeft01Icon, Book02Icon, LibraryIcon, MailSend01Icon, Search01Icon, UserIcon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk, useCatalogue, useMyEnrolmentRequests } from '../../api/queries.ts';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Button } from '../../components/ui/button.tsx';
import { TextArea } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Panel, Skeleton, Tabs, TabsContent, TabsList } from '../../components/ui/misc.tsx';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter, Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, OfflineBanner } from '../../components/ui/states.tsx';
import { formatLongDate } from '../../lib/format.ts';
import { cn, tintFor, TINT_CLASSES } from '../../lib/utils.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { SearchInput } from '../courses/SearchInput.tsx';
import { AdminError } from '../admin/shared.tsx';
import { RequestStatusChip } from './shared.tsx';
import { WindowLine, windowText } from './EnrolmentWindow.tsx';

function useRefreshRequests() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: qk.registrationAll });
}

function RequestDialog({ course, onClose }: { course: CatalogueCourseDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefreshRequests();
  const [message, setMessage] = useState('');
  const send = useMutation({
    mutationFn: () => endpoints.enrolmentRequests.create({ moodleCourseId: course!.moodleId, ...(message.trim() ? { message: message.trim() } : {}) }),
    onSuccess: async () => {
      toast.success(t('registration.catalogue.sent', { course: course!.fullname }));
      await refresh();
      onClose();
    },
  });
  return (
    <Dialog
      open={!!course}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setMessage('');
          send.reset();
        }
      }}
    >
      {course && (
        <DialogContent title={t('registration.catalogue.requestTitle', { course: course.fullname })} description={t('registration.catalogue.requestBody')}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              send.mutate();
            }}
          >
            <AdminError error={send.error} />
            <TextArea
              label={t('registration.catalogue.messageLabel')}
              description={t('registration.catalogue.messageHelp')}
              value={message}
              maxLength={500}
              onChange={(e) => setMessage(e.target.value)}
              className="min-h-24"
            />
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={send.isPending} aria-busy={send.isPending || undefined}>
                {send.isPending ? <Spinner size={18} /> : <Icon icon={MailSend01Icon} size={18} />}
                {send.isPending ? t('registration.catalogue.sending') : t('registration.catalogue.send')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}

function CancelDialog({ request, onClose }: { request: EnrolmentRequestDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefreshRequests();
  const cancel = useMutation({
    mutationFn: () => endpoints.enrolmentRequests.cancel(request!.id),
    onSuccess: async () => {
      toast.success(t('registration.catalogue.cancelled'));
      await refresh();
      onClose();
    },
    onError: () => toast.error(t('errors.code.UNKNOWN')),
  });
  return (
    <ConfirmDialog
      open={!!request}
      onOpenChange={(o) => !o && onClose()}
      title={request ? t('registration.catalogue.cancelTitle', { course: request.courseName }) : ''}
      description={t('registration.catalogue.cancelBody')}
      cancelLabel={t('registration.catalogue.keep')}
      confirmLabel={t('registration.catalogue.cancel')}
      destructive
      busy={cancel.isPending}
      onConfirm={() => cancel.mutate()}
    />
  );
}

/** Online-only action: disabled with the reason as a tooltip when offline. */
function OnlineButton({ blocked, children, ...props }: React.ComponentProps<typeof Button> & { blocked: string | null }) {
  const btn = (
    <Button {...props} aria-disabled={blocked ? true : undefined} onClick={blocked ? undefined : props.onClick}>
      {children}
      {blocked && <span className="sr-only"> — {blocked}</span>}
    </Button>
  );
  return blocked ? <Tooltip content={blocked}>{btn}</Tooltip> : btn;
}

function CourseCard({
  course,
  blocked,
  onRequest,
  onCancel,
}: {
  course: CatalogueCourseDto;
  blocked: string | null;
  onRequest: () => void;
  onCancel: (r: EnrolmentRequestDto) => void;
}) {
  const { t } = useTranslation();
  const tint = TINT_CLASSES[tintFor(String(course.moodleId))];
  const r = course.request;
  const summary = course.summary ? htmlToPlain(course.summary) : '';
  const headingId = `cat-${course.moodleId}`;
  // ADR-014: outside the enrolment period the request button is disabled, with the reason.
  const closed = course.window && !course.window.accepting ? `${windowText(t, course.window)}. ${t('registration.window.closedHint')}` : null;
  return (
    <article aria-labelledby={headingId} className="flex h-full flex-col gap-3 rounded-3xl bg-card p-5 text-card-foreground dark:border dark:border-border">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', tint.fill)} />
        <span className={cn('truncate text-micro font-bold', tint.text)}>{course.shortname}</span>
        {course.categoryName && <span className="truncate text-caption text-muted-foreground">· {course.categoryName}</span>}
      </div>
      <h2 id={headingId} className="text-subsection font-bold">
        {course.fullname}
      </h2>
      <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
        <Icon icon={UserIcon} size={16} className="shrink-0" />
        {course.teachers.length ? t('registration.catalogue.teachers', { names: course.teachers.join(', ') }) : t('registration.catalogue.noTeacher')}
      </p>
      {summary && <p className="line-clamp-3 text-body-sm text-muted-foreground">{summary}</p>}
      {course.window && (
        <WindowLine
          window={course.window}
          className={cn(
            'flex items-center gap-1.5 text-caption font-semibold',
            course.window.accepting ? 'text-success-subtle-foreground' : 'text-muted-foreground',
          )}
        />
      )}
      <div className="mt-auto flex flex-col gap-2 pt-1">
        {r && r.status !== 'CANCELLED' && (
          <div className="flex flex-wrap items-center gap-2">
            <RequestStatusChip status={r.status} />
            {r.status === 'REJECTED' && r.reason && <span className="text-caption">{t('registration.catalogue.reason', { reason: r.reason })}</span>}
          </div>
        )}
        {r?.status === 'PENDING' ? (
          <OnlineButton variant="outline" blocked={blocked} onClick={() => onCancel(r)} aria-label={t('registration.catalogue.cancelLabel', { course: course.fullname })}>
            {t('registration.catalogue.cancel')}
          </OnlineButton>
        ) : (
          <OnlineButton
            blocked={blocked ?? closed}
            onClick={onRequest}
            aria-label={r?.status === 'REJECTED' ? t('registration.catalogue.requestAgainLabel', { course: course.fullname }) : t('registration.catalogue.requestLabel', { course: course.fullname })}
          >
            <Icon icon={MailSend01Icon} size={18} />
            {r?.status === 'REJECTED' ? t('registration.catalogue.requestAgain') : t('registration.catalogue.request')}
          </OnlineButton>
        )}
      </div>
    </article>
  );
}

function RequestsList({ requests, blocked, onCancel }: { requests: EnrolmentRequestDto[]; blocked: string | null; onCancel: (r: EnrolmentRequestDto) => void }) {
  const { t } = useTranslation();
  if (requests.length === 0) {
    return (
      <Panel>
        <EmptyState icon={MailSend01Icon} title={t('registration.catalogue.noRequests')} body={t('registration.catalogue.noRequestsBody')} />
      </Panel>
    );
  }
  return (
    <Panel className="p-2 sm:p-3">
      <ul className="flex flex-col divide-y divide-border">
        {requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 py-3">
            <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
              <span className="text-body font-bold">{r.courseName}</span>
              <span className="text-caption text-muted-foreground">
                {r.decidedAt && r.decidedBy
                  ? t('registration.catalogue.decidedOn', { name: r.decidedBy, date: formatLongDate(r.decidedAt, true) })
                  : t('registration.catalogue.requestedOn', { date: formatLongDate(r.createdAt, true) })}
              </span>
              {r.status === 'REJECTED' && r.reason && <span className="text-body-sm">{t('registration.catalogue.reason', { reason: r.reason })}</span>}
              {r.status === 'APPROVED' && <span className="text-body-sm">{t('registration.catalogue.approvedHint')}</span>}
            </div>
            <RequestStatusChip status={r.status} />
            {r.status === 'PENDING' && (
              <OnlineButton variant="outline" size="sm" blocked={blocked} onClick={() => onCancel(r)} aria-label={t('registration.catalogue.cancelLabel', { course: r.courseName })}>
                {t('registration.catalogue.cancel')}
              </OnlineButton>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function CataloguePage() {
  const { t } = useTranslation();
  const { online } = useSync();
  const catalogue = useCatalogue(online);
  const requests = useMyEnrolmentRequests(online);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('courses');
  const [requesting, setRequesting] = useState<CatalogueCourseDto | null>(null);
  const [cancelling, setCancelling] = useState<EnrolmentRequestDto | null>(null);
  const blocked = online ? null : t('common.unavailableOffline');

  usePageTitle(t('registration.catalogue.title'), catalogue.isSuccess ? t('registration.catalogue.subtitle', { count: catalogue.data.length }) : undefined);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = catalogue.data ?? [];
    if (!needle) return list;
    return list.filter((c) => c.fullname.toLowerCase().includes(needle) || c.shortname.toLowerCase().includes(needle) || c.teachers.some((n) => n.toLowerCase().includes(needle)));
  }, [catalogue.data, q]);
  const pendingCount = (requests.data ?? []).filter((r) => r.status === 'PENDING').length;

  return (
    <>
      {!online && <OfflineBanner>{t('registration.catalogue.offline')}</OfflineBanner>}
      <Link to="/courses" className="-my-2 inline-flex min-h-11 items-center gap-1.5 self-start text-body-sm font-semibold text-primary hover:underline">
        <Icon icon={ArrowLeft01Icon} size={18} />
        {t('registration.catalogue.myCourses')}
      </Link>
      <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
        <TabsList
          label={t('registration.catalogue.tabs')}
          tabs={[
            { value: 'courses', label: t('registration.catalogue.tabCourses') },
            { value: 'requests', label: pendingCount ? t('registration.catalogue.tabRequestsCount', { count: pendingCount }) : t('registration.catalogue.tabRequests') },
          ]}
        />
        <TabsContent value="courses" className="flex flex-col gap-4 outline-none">
          <SearchInput label={t('registration.catalogue.filter')} value={q} onChange={setQ} className="w-full sm:w-80" />
          {catalogue.isPending && online ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4 md:gap-5" aria-busy="true">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-52 rounded-3xl" />
              ))}
            </div>
          ) : catalogue.isError ? (
            <ErrorPanel error={catalogue.error} onRetry={() => void catalogue.refetch()} />
          ) : !catalogue.data ? (
            <Panel>
              <EmptyState icon={LibraryIcon} title={t('registration.catalogue.offline')} />
            </Panel>
          ) : catalogue.data.length === 0 ? (
            <Panel>
              <EmptyState icon={Book02Icon} title={t('registration.catalogue.empty')} body={t('registration.catalogue.emptyBody')} />
            </Panel>
          ) : shown.length === 0 ? (
            <Panel>
              <EmptyState
                icon={Search01Icon}
                title={t('registration.catalogue.noMatch', { q: q.trim() })}
                action={
                  <Button variant="outline" onClick={() => setQ('')}>
                    {t('common.clearFilter')}
                  </Button>
                }
              />
            </Panel>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4 md:gap-5">
              {shown.map((c) => (
                <li key={c.moodleId} className="flex">
                  <div className="w-full">
                    <CourseCard course={c} blocked={blocked} onRequest={() => setRequesting(c)} onCancel={setCancelling} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="requests" className="outline-none">
          {requests.isPending && online ? (
            <Skeleton className="h-40 rounded-3xl" />
          ) : requests.isError ? (
            <ErrorPanel error={requests.error} onRetry={() => void requests.refetch()} />
          ) : (
            <RequestsList requests={requests.data ?? []} blocked={blocked} onCancel={setCancelling} />
          )}
        </TabsContent>
      </Tabs>
      <RequestDialog course={requesting} onClose={() => setRequesting(null)} />
      <CancelDialog request={cancelling} onClose={() => setCancelling(null)} />
    </>
  );
}
