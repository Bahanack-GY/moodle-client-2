/**
 * "Demandes" (ADR-014): every enrolment request the viewer may decide —
 * teachers: the courses they teach (Moodle's truth); ADMIN / SUPERADMIN: every
 * course — on one page. One-click accept, refuse with an optional reason,
 * multi-select with bulk accept / refuse (one server call, per-item results),
 * the history (who decided, the reason), and each course's enrolment period.
 * Decisions feel instant: rows leave the list at once and come back if the
 * server refuses. Online only.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { UserRole, type EnrolmentRequestDto, type ReviewableCourseDto } from '@mc/types';
import { Book02Icon, Cancel01Icon, Edit02Icon, MailSend01Icon, Search01Icon, Tick02Icon, UserAdd01Icon } from '@hugeicons/core-free-icons';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { endpoints } from '../../api/endpoints.ts';
import { errorMessage, messageForCode } from '../../api/errors.ts';
import { qk, useEnrolmentReview, useEnrolmentWindows } from '../../api/queries.ts';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SelectField, TextArea } from '../../components/ui/field.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Avatar, CountBadge, Panel, PanelHeader, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, OfflineBanner } from '../../components/ui/states.tsx';
import { formatMediumDate } from '../../lib/format.ts';
import { cn, tintFor, TINT_CLASSES } from '../../lib/utils.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { SearchInput } from '../courses/SearchInput.tsx';
import { WindowDialog, WindowLine, WindowStatusChip, windowDate, windowText } from './EnrolmentWindow.tsx';
import { RequestStatusChip } from './shared.tsx';

type Tab = 'pending' | 'decided';
type Decision = { r: EnrolmentRequestDto; action: 'approve' | 'reject'; reason?: string };
type BulkDecision = { action: 'APPROVE' | 'REJECT'; ids: string[]; reason?: string };

/** Lower case without accents: "Aïcha" matches "aicha". */
const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function CourseTag({ r }: { r: EnrolmentRequestDto }) {
  const tint = TINT_CLASSES[tintFor(String(r.moodleCourseId))];
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-caption">
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', tint.fill)} />
      {r.courseShortName && <span className={cn('shrink-0 font-bold', tint.text)}>{r.courseShortName}</span>}
      <span className="truncate text-muted-foreground">{r.courseName}</span>
    </span>
  );
}

function Message({ text, label }: { text: string; label: string }) {
  return (
    <figure className="rounded-xl bg-muted p-3 text-body-sm sm:ms-[5.25rem]">
      <figcaption className="mb-1 text-caption font-semibold text-muted-foreground">{label}</figcaption>
      <blockquote className="whitespace-pre-line">{text}</blockquote>
    </figure>
  );
}

/** Refuse one or several requests; the reason is optional. Closes at once (optimistic). */
function ReasonDialog({
  open,
  title,
  description,
  onConfirm,
  onClose,
  onCloseAutoFocus,
}: {
  open: boolean;
  title: string;
  description: string;
  onConfirm: (reason: string | undefined) => void;
  onClose: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setReason('');
        }
      }}
    >
      {open && (
        <DialogContent title={title} description={description} onCloseAutoFocus={onCloseAutoFocus}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              onConfirm(reason.trim() || undefined);
              setReason('');
            }}
          >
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
              <Button type="submit" variant="destructive">
                <Icon icon={Cancel01Icon} size={18} />
                {t('registration.review.rejectConfirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}

function PendingRow({
  r,
  showCourse,
  selected,
  disabled,
  onSelect,
  onApprove,
  onReject,
}: {
  r: EnrolmentRequestDto;
  showCourse: boolean;
  selected: boolean;
  disabled: boolean;
  onSelect: (v: boolean) => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { t } = useTranslation();
  const name = r.requester.name;
  return (
    <li data-request={r.id} className={cn('flex flex-col gap-3 rounded-2xl px-2 py-3 sm:px-3', selected && 'bg-primary-subtle/50')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          <label className="-m-1 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-muted">
            <input
              type="checkbox"
              className="size-[1.125rem] cursor-pointer"
              checked={selected}
              disabled={disabled}
              aria-label={t('registration.demandes.selectRow', { name })}
              onChange={(e) => onSelect(e.target.checked)}
            />
          </label>
          <Avatar name={name} size={40} className="max-sm:hidden" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body font-bold">{name}</span>
            {showCourse && <CourseTag r={r} />}
            <span className="text-caption text-muted-foreground">
              {r.requester.username} · {t('registration.demandes.requested', { date: windowDate(t, r.createdAt) })}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:ps-12">
          <Button size="sm" data-action="approve" disabled={disabled} aria-label={t('registration.review.approveLabel', { name })} onClick={onApprove}>
            <Icon icon={Tick02Icon} size={18} />
            {t('registration.review.approve')}
          </Button>
          <Button size="sm" variant="outline-destructive" disabled={disabled} aria-label={t('registration.review.rejectLabel', { name })} onClick={onReject}>
            <Icon icon={Cancel01Icon} size={18} />
            {t('registration.review.reject')}
          </Button>
        </div>
      </div>
      {r.message && <Message text={r.message} label={t('registration.review.message')} />}
    </li>
  );
}

function DecidedRow({ r, showCourse }: { r: EnrolmentRequestDto; showCourse: boolean }) {
  const { t } = useTranslation();
  const when = r.decidedAt ? windowDate(t, r.decidedAt) : '';
  const by = r.decidedBy ?? '—';
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 px-2 py-3 sm:px-3">
      <Avatar name={r.requester.name} size={40} className="max-sm:hidden" />
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <span className="text-body font-bold">{r.requester.name}</span>
        {showCourse && <CourseTag r={r} />}
        <span className="text-caption text-muted-foreground">
          {r.status === 'APPROVED' ? t('registration.demandes.approvedBy', { name: by, date: when }) : t('registration.demandes.rejectedBy', { name: by, date: when })}
        </span>
        {r.status === 'REJECTED' && r.reason && <span className="text-body-sm">{t('registration.catalogue.reason', { reason: r.reason })}</span>}
      </div>
      <RequestStatusChip status={r.status} />
    </li>
  );
}

/** Indeterminate-aware "select all" checkbox. */
function SelectAll({ count, checked, indeterminate, disabled, onChange }: { count: number; checked: boolean; indeterminate: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-full px-2.5 text-body-sm font-semibold hover:bg-muted">
      <input ref={ref} type="checkbox" className="size-[1.125rem] cursor-pointer" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {t('registration.demandes.selectAll', { count })}
    </label>
  );
}

/** The period of the selected course (aside). */
function CourseWindowPanel({ course, onEdit }: { course: ReviewableCourseDto; onEdit: () => void }) {
  const { t } = useTranslation();
  const w = course.window;
  return (
    <Panel aria-labelledby="window-title">
      <PanelHeader id="window-title" title={t('registration.window.title')} action={<WindowStatusChip status={w.status} />} />
      <p className="text-body-sm font-semibold">
        {course.shortname} · {course.fullname}
      </p>
      <p className="mt-1 text-body-sm">{windowText(t, w)}</p>
      {!w.accepting && <p className="mt-1 text-caption text-muted-foreground">{t('registration.window.pendingNote')}</p>}
      <p className="mt-3 text-caption text-muted-foreground">
        {w.updatedBy && w.updatedAt ? t('registration.window.updatedBy', { name: w.updatedBy, date: formatMediumDate(w.updatedAt) }) : t('registration.window.never')}
      </p>
      <Button variant="outline" className="mt-4 w-full" onClick={onEdit}>
        <Icon icon={Edit02Icon} size={18} />
        {t('registration.window.edit')}
      </Button>
    </Panel>
  );
}

/** Every reviewable course's period at a glance (aside, "Tous les cours"). */
function WindowsOverview({ courses, onEdit, onPick }: { courses: ReviewableCourseDto[]; onEdit: (c: ReviewableCourseDto) => void; onPick: (c: ReviewableCourseDto) => void }) {
  const { t } = useTranslation();
  return (
    <Panel aria-labelledby="windows-title" className="p-4 sm:p-5">
      <PanelHeader id="windows-title" title={t('registration.window.overviewTitle')} />
      <p className="-mt-2 mb-3 text-body-sm text-muted-foreground">{t('registration.window.overviewIntro')}</p>
      <ul aria-label={t('registration.window.overviewLabel')} className="flex flex-col divide-y divide-border">
        {courses.map((c) => (
          <li key={c.moodleCourseId} className="flex items-start gap-2 py-2.5">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <button
                type="button"
                onClick={() => onPick(c)}
                className="flex min-h-6 items-center gap-2 self-start rounded-md text-start text-body-sm font-bold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span className="line-clamp-2">{c.fullname}</span>
                {c.pending > 0 && <CountBadge count={c.pending} />}
                {c.pending > 0 && <span className="sr-only">{t('registration.notifications.toReview', { count: c.pending })}</span>}
              </button>
              <WindowLine window={c.window} />
            </div>
            <Button variant="ghost" size="icon" aria-label={t('registration.window.editLabel', { course: c.fullname })} onClick={() => onEdit(c)}>
              <Icon icon={Edit02Icon} size={18} />
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function DemandesPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user, isTeacher } = useAuth();
  const isAdmin = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERADMIN;
  const allowed = isTeacher || isAdmin;
  const { online } = useSync();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('status') === 'decided' ? 'decided' : 'pending';
  const courseId = Number(params.get('course')) || null;
  const [q, setQ] = useState('');

  const pending = useEnrolmentReview(null, allowed && online);
  const decided = useEnrolmentReview(null, allowed && online && tab === 'decided', 'DECIDED');
  const windows = useEnrolmentWindows(allowed && online);

  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [rejecting, setRejecting] = useState<EnrolmentRequestDto | null>(null);
  const [bulkRejecting, setBulkRejecting] = useState<string[] | null>(null);
  const [editing, setEditing] = useState<ReviewableCourseDto | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** Where focus goes once decided rows leave the list (next row, else the heading). */
  const focusNext = useRef<string | null>(null);

  const pendingAll = pending.data ?? [];
  usePageTitle(
    t('registration.demandes.title'),
    pending.isSuccess ? (pendingAll.length ? t('registration.demandes.subtitle', { count: pendingAll.length }) : t('registration.demandes.subtitleNone')) : undefined,
  );

  const setParam = (key: string, value: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (value) n.set(key, value);
        else n.delete(key);
        return n;
      },
      { replace: true },
    );

  // Course choices: the reviewable courses (with their period); falls back to the courses seen in the requests.
  const courses: ReviewableCourseDto[] = useMemo(() => windows.data ?? [], [windows.data]);
  const pendingByCourse = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of pendingAll) if (!hidden.has(r.id)) m.set(r.moodleCourseId, (m.get(r.moodleCourseId) ?? 0) + 1);
    return m;
  }, [pendingAll, hidden]);
  const courseOptions = useMemo(() => {
    const opts = new Map<number, string>(courses.map((c) => [c.moodleCourseId, c.fullname]));
    for (const r of [...pendingAll, ...(decided.data ?? [])]) if (!opts.has(r.moodleCourseId)) opts.set(r.moodleCourseId, r.courseName);
    return [...opts].sort((a, b) => a[1].localeCompare(b[1], 'fr'));
  }, [courses, pendingAll, decided.data]);
  const selectedCourse = courseId ? (courses.find((c) => c.moodleCourseId === courseId) ?? null) : null;

  const needle = fold(q.trim());
  const matches = (r: EnrolmentRequestDto) =>
    (!courseId || r.moodleCourseId === courseId) && (!needle || fold(r.requester.name).includes(needle) || r.requester.username.includes(needle));
  const visible = pendingAll.filter((r) => !hidden.has(r.id) && matches(r));
  const history = (decided.data ?? []).filter(matches);
  const chosen = visible.filter((r) => selected.has(r.id));
  const showCourse = !courseId;
  const pendingCount = pendingAll.filter((r) => !hidden.has(r.id)).length;

  const hide = (ids: string[]) => setHidden((h) => new Set([...h, ...ids]));
  const unhide = (ids: string[]) =>
    setHidden((h) => {
      const n = new Set(h);
      for (const id of ids) n.delete(id);
      return n;
    });
  const deselect = (ids: string[]) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const id of ids) n.delete(id);
      return n;
    });
  const refresh = () => qc.invalidateQueries({ queryKey: qk.registrationAll });

  const planFocus = (ids: string[]) => {
    const order = visible.map((r) => r.id);
    const last = Math.max(...ids.map((id) => order.indexOf(id)));
    const after = order.slice(last + 1).find((id) => !ids.includes(id));
    const before = order.filter((id) => !ids.includes(id)).at(-1);
    focusNext.current = after ?? before ?? '';
  };
  const applyFocus = () => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    const el = target ? listRef.current?.querySelector<HTMLElement>(`[data-request="${target}"] [data-action="approve"]`) : null;
    (el ?? headingRef.current)?.focus();
  };
  // After rows leave: move focus there (dialogs do it in onCloseAutoFocus instead).
  useEffect(() => {
    if (!rejecting && !bulkRejecting) applyFocus();
  });

  const decide = useMutation({
    mutationFn: (v: Decision) => (v.action === 'approve' ? endpoints.enrolmentRequests.approve(v.r.id) : endpoints.enrolmentRequests.reject(v.r.id, v.reason)),
    onMutate: (v) => {
      planFocus([v.r.id]);
      hide([v.r.id]);
      deselect([v.r.id]);
    },
    onSuccess: (_d, v) => {
      toast.success(v.action === 'approve' ? t('registration.review.approved', { name: v.r.requester.name }) : t('registration.review.rejected', { name: v.r.requester.name }));
    },
    onError: (err, v) => {
      unhide([v.r.id]);
      toast.error(t('registration.demandes.failed', { name: v.r.requester.name, reason: errorMessage(t, err) }));
    },
    onSettled: refresh,
  });

  const bulk = useMutation({
    mutationFn: (v: BulkDecision) => endpoints.enrolmentRequests.bulk(v),
    onMutate: (v) => {
      planFocus(v.ids);
      hide(v.ids);
      setSelected(new Set());
    },
    onSuccess: (res, v) => {
      const failed = res.results.filter((x) => !x.ok);
      unhide(failed.map((x) => x.id));
      setSelected(new Set(failed.map((x) => x.id)));
      if (res.succeeded) {
        toast.success(t(v.action === 'APPROVE' ? 'registration.demandes.bulkApproved' : 'registration.demandes.bulkRejected', { count: res.succeeded }));
      }
      if (failed.length) toast.error(t('registration.demandes.bulkFailed', { count: failed.length, reason: messageForCode(t, failed[0]!.code) }));
    },
    onError: (err, v) => {
      unhide(v.ids);
      setSelected(new Set(v.ids));
      toast.error(errorMessage(t, err));
    },
    onSettled: refresh,
  });

  if (!allowed) return <Navigate to="/" replace />;

  const dialogFocus = (e: Event) => {
    e.preventDefault();
    applyFocus();
  };
  const busy = !online;

  let body: ReactNode;
  if (tab === 'pending') {
    if (pending.isPending && online) body = <Skeleton className="h-64 rounded-3xl" />;
    else if (pending.isError) body = <ErrorPanel error={pending.error} onRetry={() => void pending.refetch()} />;
    else if (visible.length === 0) body = <EmptyList q={q.trim()} course={!!courseId} onClear={() => setQ('')} noCourses={windows.isSuccess && courses.length === 0} />;
    else {
      const all = chosen.length === visible.length;
      body = (
        <Panel aria-labelledby="pending-title" className="p-2 sm:p-3">
          <h2 id="pending-title" ref={headingRef} tabIndex={-1} className="sr-only">
            {t('registration.demandes.listLabel')}
          </h2>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-1 pb-2">
            <SelectAll
              count={visible.length}
              checked={all}
              indeterminate={chosen.length > 0 && !all}
              disabled={busy}
              onChange={(v) => setSelected(v ? new Set(visible.map((r) => r.id)) : new Set())}
            />
          </div>
          <ul ref={listRef} aria-label={t('registration.demandes.listLabel')} className="flex flex-col gap-1 pt-1">
            {visible.map((r) => (
              <PendingRow
                key={r.id}
                r={r}
                showCourse={showCourse}
                selected={selected.has(r.id)}
                disabled={busy}
                onSelect={(v) => setSelected((s) => (v ? new Set([...s, r.id]) : new Set([...s].filter((x) => x !== r.id))))}
                onApprove={() => decide.mutate({ r, action: 'approve' })}
                onReject={() => setRejecting(r)}
              />
            ))}
          </ul>
          {chosen.length > 0 && (
            // Sticks to the bottom of the screen while the list scrolls.
            <div className="sticky bottom-3 z-10 mt-2 flex flex-wrap items-center gap-2 rounded-2xl bg-popover p-2 ps-4 shadow-float dark:border dark:border-border">
              <span role="status" className="me-auto text-body-sm font-bold">
                {t('registration.demandes.selected', { count: chosen.length })}
              </span>
              <Button size="icon" variant="ghost" className="sm:order-last" aria-label={t('registration.demandes.clearSelection')} onClick={() => setSelected(new Set())}>
                <Icon icon={Cancel01Icon} size={18} />
              </Button>
              {/* Phone: two equal buttons on their own row, short visible labels (full name for assistive tech). */}
              <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
                <Button
                  size="sm"
                  aria-label={t('registration.demandes.approveSelected')}
                  onClick={() => bulk.mutate({ action: 'APPROVE', ids: chosen.map((r) => r.id) })}
                  disabled={busy}
                >
                  <Icon icon={Tick02Icon} size={18} />
                  <span className="sm:hidden">{t('registration.review.approve')}</span>
                  <span className="max-sm:hidden">{t('registration.demandes.approveSelected')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline-destructive"
                  aria-label={t('registration.demandes.rejectSelected')}
                  onClick={() => setBulkRejecting(chosen.map((r) => r.id))}
                  disabled={busy}
                >
                  <Icon icon={Cancel01Icon} size={18} />
                  <span className="sm:hidden">{t('registration.review.reject')}</span>
                  <span className="max-sm:hidden">{t('registration.demandes.rejectSelected')}</span>
                </Button>
              </div>
            </div>
          )}
        </Panel>
      );
    }
  } else if (decided.isPending && online) body = <Skeleton className="h-64 rounded-3xl" />;
  else if (decided.isError) body = <ErrorPanel error={decided.error} onRetry={() => void decided.refetch()} />;
  else if (history.length === 0) {
    body = needle ? (
      <EmptyList q={q.trim()} course={!!courseId} onClear={() => setQ('')} />
    ) : (
      <Panel>
        <EmptyState icon={MailSend01Icon} title={t('registration.demandes.emptyDecided')} />
      </Panel>
    );
  } else {
    body = (
      <Panel className="p-2 sm:p-3">
        <ul aria-label={t('registration.demandes.historyLabel')} className="flex flex-col divide-y divide-border">
          {history.map((r) => (
            <DecidedRow key={r.id} r={r} showCourse={showCourse} />
          ))}
        </ul>
      </Panel>
    );
  }

  return (
    <>
      {!online && <OfflineBanner>{t('registration.demandes.offline')}</OfflineBanner>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <div role="group" aria-label={t('registration.demandes.filters')} className="flex flex-wrap items-center gap-3">
            <Segmented<Tab>
              label={t('registration.demandes.statusLabel')}
              value={tab}
              onChange={(v) => setParam('status', v === 'decided' ? 'decided' : null)}
              options={[
                { value: 'pending', label: pendingCount ? t('registration.demandes.pendingCount', { count: pendingCount }) : t('registration.demandes.pending') },
                { value: 'decided', label: t('registration.demandes.decided') },
              ]}
            />
            <SelectField
              label={t('registration.demandes.course')}
              hideLabel
              leading={<Icon icon={Book02Icon} size={18} />}
              value={courseId ?? ''}
              onChange={(e) => {
                setParam('course', e.target.value || null);
                setSelected(new Set());
              }}
              containerClassName="w-full sm:w-64"
            >
              <option value="">{t('registration.demandes.allCourses')}</option>
              {courseOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {pendingByCourse.get(id) ? t('registration.demandes.courseOption', { course: name, count: pendingByCourse.get(id) }) : name}
                </option>
              ))}
            </SelectField>
            <SearchInput label={t('registration.demandes.search')} value={q} onChange={setQ} className="w-full sm:w-64" />
          </div>
          {body}
        </div>
        <aside className="flex flex-col gap-4">
          {windows.isPending && online ? (
            <Skeleton className="h-48 rounded-3xl" />
          ) : windows.isError ? (
            <ErrorPanel error={windows.error} onRetry={() => void windows.refetch()} />
          ) : selectedCourse ? (
            <CourseWindowPanel course={selectedCourse} onEdit={() => setEditing(selectedCourse)} />
          ) : courses.length ? (
            <WindowsOverview courses={courses} onEdit={setEditing} onPick={(c) => setParam('course', String(c.moodleCourseId))} />
          ) : null}
        </aside>
      </div>

      <ReasonDialog
        open={!!rejecting}
        title={rejecting ? t('registration.review.rejectTitle', { name: rejecting.requester.name }) : ''}
        description={t('registration.review.rejectBody')}
        onClose={() => setRejecting(null)}
        onCloseAutoFocus={dialogFocus}
        onConfirm={(reason) => {
          const r = rejecting!;
          setRejecting(null);
          decide.mutate({ r, action: 'reject', reason });
        }}
      />
      <ReasonDialog
        open={!!bulkRejecting}
        title={bulkRejecting ? t('registration.demandes.bulkRejectTitle', { count: bulkRejecting.length }) : ''}
        description={t('registration.demandes.bulkRejectBody')}
        onClose={() => setBulkRejecting(null)}
        onCloseAutoFocus={dialogFocus}
        onConfirm={(reason) => {
          const ids = bulkRejecting!;
          setBulkRejecting(null);
          bulk.mutate({ action: 'REJECT', ids, ...(reason ? { reason } : {}) });
        }}
      />
      <WindowDialog
        course={editing ? { moodleCourseId: editing.moodleCourseId, name: editing.fullname } : null}
        window={editing?.window ?? null}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

function EmptyList({ q, course, onClear, noCourses }: { q: string; course: boolean; onClear: () => void; noCourses?: boolean }) {
  const { t } = useTranslation();
  if (q) {
    return (
      <Panel>
        <EmptyState
          icon={Search01Icon}
          title={t('registration.demandes.noMatch', { q })}
          action={
            <Button variant="outline" onClick={onClear}>
              {t('common.clearFilter')}
            </Button>
          }
        />
      </Panel>
    );
  }
  if (noCourses) {
    return (
      <Panel>
        <EmptyState icon={Book02Icon} title={t('registration.demandes.noCourses')} body={t('registration.demandes.noCoursesBody')} />
      </Panel>
    );
  }
  return (
    <Panel>
      <EmptyState
        icon={UserAdd01Icon}
        title={course ? t('registration.demandes.emptyCourse') : t('registration.demandes.empty')}
        body={course ? undefined : t('registration.demandes.emptyBody')}
      />
    </Panel>
  );
}
