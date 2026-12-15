/**
 * Administration → Candidatures enseignants (ADR-013, SUPERADMIN only: identity
 * documents are sensitive). List → review one application (`?id=`), view its
 * documents in the page, approve (creates the Moodle account, optional
 * courses) or refuse with a reason. Documents are deleted after the decision.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { TeacherApplicationDocumentDto, TeacherApplicationDto, TeacherApplicationStatus, TeacherApplicationSummaryDto } from '@mc/types';
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Download04Icon,
  File01Icon,
  Image01Icon,
  Tick02Icon,
  UserCheck01Icon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox, TextArea } from '../../components/ui/field.tsx';
import { Icon, Spinner, type IconSvg } from '../../components/ui/icon.tsx';
import { Avatar, Chip, Panel, PanelHeader, Segmented, Skeleton, type ChipTone } from '../../components/ui/misc.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel } from '../../components/ui/states.tsx';
import { formatBytes, formatLongDate, formatTime } from '../../lib/format.ts';
import { AdminError, dateTime } from './shared.tsx';

type Filter = 'PENDING' | 'DECIDED';

const STATUS: Record<TeacherApplicationStatus, { tone: ChipTone; icon: IconSvg }> = {
  PENDING: { tone: 'warning', icon: Clock01Icon },
  APPROVED: { tone: 'success', icon: CheckmarkCircle02Icon },
  REJECTED: { tone: 'destructive', icon: Cancel01Icon },
};

function StatusChip({ status }: { status: TeacherApplicationStatus }) {
  const { t } = useTranslation();
  return (
    <Chip tone={STATUS[status].tone} icon={STATUS[status].icon}>
      {t(`registration.applications.status.${status}`)}
    </Chip>
  );
}

const fullName = (a: Pick<TeacherApplicationSummaryDto, 'firstname' | 'lastname'>) => `${a.firstname} ${a.lastname}`.trim();

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------
function ApplicationList({ filter }: { filter: Filter }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: qk.teacherApplications(filter), queryFn: () => endpoints.admin.teacherApplications(filter) });
  if (q.isPending) return <Skeleton className="h-40 rounded-3xl" />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0) {
    return (
      <Panel>
        <EmptyState
          icon={UserCheck01Icon}
          title={filter === 'PENDING' ? t('registration.applications.empty') : t('registration.applications.emptyDecided')}
          body={filter === 'PENDING' ? t('registration.applications.emptyBody') : undefined}
        />
      </Panel>
    );
  }
  return (
    <Panel className="p-2 sm:p-3">
      <ul aria-label={t('registration.applications.tableLabel')} className="flex flex-col divide-y divide-border">
        {q.data.map((a) => {
          const name = fullName(a);
          return (
            <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 py-3">
              <Avatar name={name} size={40} />
              <div className="flex min-w-0 flex-1 basis-56 flex-col">
                <span className="truncate text-body font-bold">{name}</span>
                <span className="truncate text-caption text-muted-foreground">
                  {a.institution} · {a.email}
                </span>
              </div>
              <span className="text-caption text-muted-foreground">
                {a.status === 'PENDING' || !a.decidedAt ? dateTime(a.createdAt, '—') : dateTime(a.decidedAt, '—')}
              </span>
              <StatusChip status={a.status} />
              <Link
                to={`/admin/teacher-applications?id=${encodeURIComponent(a.id)}`}
                aria-label={t(a.status === 'PENDING' ? 'registration.applications.reviewLabel' : 'registration.applications.viewLabel', { name })}
                className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-body-sm font-semibold text-primary hover:bg-muted"
              >
                {a.status === 'PENDING' ? t('registration.applications.review') : t('registration.applications.view')}
                <Icon icon={ArrowRight01Icon} size={16} />
              </Link>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Document viewer (authenticated fetch → object URL; images and PDFs inline)
// ---------------------------------------------------------------------------
function DocumentViewer({ applicationId, doc }: { applicationId: string; doc: TeacherApplicationDocumentDto }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    endpoints.admin
      .teacherDocumentBlob(applicationId, doc.id, ctrl.signal)
      .then((b) => {
        objectUrl = URL.createObjectURL(new Blob([b], { type: doc.mimeType }));
        setUrl(objectUrl);
      })
      .catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => {
      ctrl.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [applicationId, doc.id, doc.mimeType]);

  const label = `${t(`registration.applications.kind.${doc.kind}`)} · ${doc.filename}`;
  return (
    <figure className="flex flex-col gap-3 rounded-2xl border border-border p-3">
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body-sm font-semibold">{label}</span>
        {url && (
          <a href={url} download={doc.filename} className="inline-flex min-h-11 items-center gap-1.5 text-body-sm font-semibold text-primary hover:underline">
            <Icon icon={Download04Icon} size={18} />
            {t('registration.applications.download')}
          </a>
        )}
      </figcaption>
      {failed ? (
        <p role="alert" className="text-body-sm text-destructive">
          {t('registration.applications.docError')}
        </p>
      ) : !url ? (
        <div role="status" className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <Spinner size={18} />
          {t('registration.applications.docLoading')}
        </div>
      ) : doc.mimeType === 'application/pdf' ? (
        <iframe title={label} src={url} className="h-[70vh] w-full rounded-xl border border-border bg-muted" />
      ) : (
        <img src={url} alt={label} className="mx-auto max-h-[70vh] w-auto max-w-full rounded-xl object-contain" />
      )}
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------
function ApproveDialog({ app, open, onOpenChange }: { app: TeacherApplicationDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [courses, setCourses] = useState<number[]>([]);
  const list = useQuery({ queryKey: qk.admin('courses'), queryFn: endpoints.admin.courses, enabled: open });
  const approve = useMutation({
    mutationFn: () => endpoints.admin.approveTeacherApplication(app.id, courses.length ? { courseMoodleIds: courses } : {}),
    onSuccess: async (res) => {
      toast.success(t('registration.applications.approved', { username: res.username }));
      if (res.warning) toast.warning(`${t('registration.applications.warningTitle')} — ${res.warning}`);
      await qc.invalidateQueries({ queryKey: qk.adminAll });
      onOpenChange(false);
    },
  });
  useEffect(() => {
    if (open) {
      setCourses([]);
      approve.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        title={t('registration.applications.approveTitle', { name: fullName(app) })}
        description={t('registration.applications.approveBody', { username: app.username })}
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            approve.mutate();
          }}
        >
          <AdminError error={approve.error} />
          <fieldset className="flex flex-col gap-1 rounded-xl border border-border p-4">
            <legend className="px-1 text-caption font-semibold">{t('registration.applications.coursesLegend')}</legend>
            {list.isPending ? (
              <Spinner size={18} />
            ) : list.isError ? (
              <p className="text-body-sm text-muted-foreground">{t('registration.applications.coursesUnavailable')}</p>
            ) : list.data.length === 0 ? (
              <p className="text-body-sm text-muted-foreground">{t('registration.applications.noCourses')}</p>
            ) : (
              <>
                <p className="text-caption text-muted-foreground">{t('registration.applications.coursesHelp')}</p>
                <div className="grid max-h-64 grid-cols-1 gap-x-4 overflow-y-auto sm:grid-cols-2">
                  {list.data.map((c) => (
                    <Checkbox
                      key={c.moodleId}
                      label={`${c.fullname} (${c.shortname})`}
                      checked={courses.includes(c.moodleId)}
                      onChange={(e) => setCourses((cs) => (e.target.checked ? [...cs, c.moodleId] : cs.filter((x) => x !== c.moodleId)))}
                    />
                  ))}
                </div>
              </>
            )}
          </fieldset>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={approve.isPending} aria-busy={approve.isPending || undefined}>
              {approve.isPending ? <Spinner size={18} /> : <Icon icon={Tick02Icon} size={18} />}
              {t('registration.applications.approveConfirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({ app, open, onOpenChange }: { app: TeacherApplicationDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const reject = useMutation({
    mutationFn: () => endpoints.admin.rejectTeacherApplication(app.id, reason.trim()),
    onSuccess: async () => {
      toast.success(t('registration.applications.rejected', { name: fullName(app) }));
      await qc.invalidateQueries({ queryKey: qk.adminAll });
      onOpenChange(false);
    },
  });
  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
      reject.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('registration.applications.rejectTitle', { name: fullName(app) })} description={t('registration.applications.rejectBody')}>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (reason.trim().length < 3) {
              setError(t('registration.applications.reasonRequired'));
              (e.currentTarget.querySelector('textarea') as HTMLTextAreaElement | null)?.focus();
              return;
            }
            reject.mutate();
          }}
        >
          <AdminError error={reject.error} />
          <TextArea
            label={t('registration.applications.reasonLabel')}
            value={reason}
            maxLength={1000}
            required
            error={error}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) setError(null);
            }}
            className="min-h-28"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="destructive" disabled={reject.isPending} aria-busy={reject.isPending || undefined}>
              {reject.isPending && <Spinner size={18} />}
              {t('registration.applications.rejectConfirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------
function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption font-semibold text-muted-foreground">{label}</dt>
      <dd className="text-body-sm break-words">{children}</dd>
    </div>
  );
}

function ApplicationDetail({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: qk.teacherApplication(id), queryFn: () => endpoints.admin.teacherApplication(id) });
  const [shown, setShown] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);

  const back = (
    <Link to="/admin/teacher-applications" className="-my-2 inline-flex min-h-11 items-center gap-1.5 self-start text-body-sm font-semibold text-primary hover:underline">
      <Icon icon={ArrowLeft01Icon} size={18} />
      {t('registration.applications.title')}
    </Link>
  );
  if (q.isPending) {
    return (
      <>
        {back}
        <Skeleton className="h-64 rounded-3xl" />
      </>
    );
  }
  if (q.isError) {
    return (
      <>
        {back}
        <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />
      </>
    );
  }
  const a = q.data;
  const name = fullName(a);
  const doc = a.documents.find((d) => d.id === shown) ?? null;
  return (
    <>
      {back}
      <Panel aria-labelledby="application-title">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Avatar name={name} size={48} />
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 id="application-title" className="text-section">
              {t('registration.applications.detailTitle', { name })}
            </h2>
            <span className="text-caption text-muted-foreground">
              {t('registration.applications.submitted', { date: formatLongDate(a.createdAt, true), time: formatTime(a.createdAt) })}
            </span>
          </div>
          <StatusChip status={a.status} />
        </div>
        {a.status !== 'PENDING' && a.decidedAt && (
          <div role="note" className="mb-4 flex flex-col gap-1 rounded-xl bg-muted p-3 text-body-sm">
            <span className="font-semibold">
              {t('registration.applications.decidedBy', {
                status: t(`registration.applications.status.${a.status}`),
                user: a.decidedBy ?? '—',
                date: formatLongDate(a.decidedAt, true),
              })}
            </span>
            {a.reason && <span>{t('registration.applications.reason', { reason: a.reason })}</span>}
          </div>
        )}
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Info label={t('registration.applications.email')}>{a.email}</Info>
          <Info label={t('registration.applications.phone')}>{a.phone}</Info>
          <Info label={t('registration.applications.username')}>{a.username}</Info>
          <Info label={t('registration.applications.institution')}>{a.institution}</Info>
          <Info label={t('registration.applications.subjects')}>{a.subjects}</Info>
          <Info label={t('registration.applications.message')}>
            {a.message ? <span className="whitespace-pre-line">{a.message}</span> : <span className="text-muted-foreground">{t('registration.applications.none')}</span>}
          </Info>
        </dl>
      </Panel>

      <Panel aria-labelledby="application-docs">
        <PanelHeader id="application-docs" title={t('registration.applications.documents')} />
        {a.documents.length === 0 ? (
          <p className="text-body-sm text-muted-foreground">{t('registration.applications.documentsDeleted')}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <ul className="flex flex-col gap-2">
              {a.documents.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-muted px-3 py-2">
                  <Icon icon={d.mimeType === 'application/pdf' ? File01Icon : Image01Icon} className="shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 basis-48 flex-col">
                    <span className="text-body-sm font-semibold">{t(`registration.applications.kind.${d.kind}`)}</span>
                    <span className="truncate text-caption text-muted-foreground">
                      {d.filename} · {formatBytes(d.size)}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant={shown === d.id ? 'secondary' : 'outline'}
                    aria-pressed={shown === d.id}
                    aria-label={t('registration.applications.openLabel', { name: d.filename })}
                    onClick={() => setShown(shown === d.id ? null : d.id)}
                  >
                    <Icon icon={ViewIcon} size={18} />
                    {t('registration.applications.open')}
                  </Button>
                </li>
              ))}
            </ul>
            {doc && <DocumentViewer applicationId={a.id} doc={doc} />}
          </div>
        )}
      </Panel>

      {a.status === 'PENDING' && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setApproving(true)}>
            <Icon icon={Tick02Icon} size={18} />
            {t('registration.applications.approve')}
          </Button>
          <Button variant="outline-destructive" onClick={() => setRejecting(true)}>
            <Icon icon={Cancel01Icon} size={18} />
            {t('registration.applications.reject')}
          </Button>
          <ApproveDialog app={a} open={approving} onOpenChange={setApproving} />
          <RejectDialog app={a} open={rejecting} onOpenChange={setRejecting} />
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------
export function TeacherApplicationsSection() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const id = params.get('id');
  const [filter, setFilter] = useState<Filter>('PENDING');
  if (id) return <ApplicationDetail id={id} />;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-body-sm text-muted-foreground">{t('registration.applications.intro')}</p>
        <Segmented<Filter>
          label={t('registration.applications.filter')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'PENDING', label: t('registration.applications.pending') },
            { value: 'DECIDED', label: t('registration.applications.decided') },
          ]}
        />
      </div>
      <ApplicationList filter={filter} />
    </>
  );
}

/** Pending applications (SUPERADMIN): the badge in the admin nav. */
export function usePendingApplications(enabled: boolean) {
  return useQuery({ queryKey: qk.teacherApplications('PENDING'), queryFn: () => endpoints.admin.teacherApplications('PENDING'), enabled, staleTime: 60_000 });
}
