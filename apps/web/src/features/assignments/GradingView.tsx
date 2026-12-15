/**
 * Teacher grading (spec §5.6): submissions list (filter + search, Up/Down to
 * move) / submission preview / "Évaluation" form. Desktop: 3 panes; below lg:
 * list -> detail navigation. Data: GET /grading/queue?assignmentId=,
 * PUT /grading/:submissionId (GradingItemDto). The contract has no submitted
 * time and no files per submission yet, so neither is shown.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { dmConversationKey, type GradingItemDto } from '@mc/types';
import { ArrowLeft01Icon, ArrowRight01Icon, AssignmentsIcon, FloppyDiskIcon, PencilEdit02Icon, Search01Icon } from '@hugeicons/core-free-icons';
import { Link } from 'react-router';
import type { AssignmentView } from '../../api/types.ts';
import { endpoints } from '../../api/endpoints.ts';
import { qk, useCourse, useGradingQueue } from '../../api/queries.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { getRuntime } from '../../runtime.ts';
import { StatusChip } from '../../components/status-chip.tsx';
import { Button, buttonVariants } from '../../components/ui/button.tsx';
import { TextArea, TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Avatar, Panel, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel, OfflineBanner } from '../../components/ui/states.tsx';
import { formatNumber, formatShortDate, formatTime, parseDecimal } from '../../lib/format.ts';
import { gradingStatus } from '../../lib/domain.ts';
import { sanitizeHtml } from '../../lib/sanitize.ts';
import { cn } from '../../lib/utils.ts';
import { DueLine, FileRow } from './shared.tsx';
import { WriteToLink } from '../messages/contacts.tsx';
import { useUser } from '../../auth/AuthProvider.tsx';

type Filter = 'all' | 'toGrade' | 'graded' | 'notSubmitted';

type Item = GradingItemDto;

function matches(s: Item, f: Filter) {
  const st = gradingStatus(s);
  if (f === 'all') return true;
  if (f === 'graded') return st === 'graded' || st === 'queued';
  if (f === 'notSubmitted') return st === 'notSubmitted';
  return st === 'submitted' || st === 'failed';
}

function SubmissionList({
  items,
  selectedId,
  onSelect,
}: {
  items: Item[];
  selectedId: string | null;
  onSelect: (id: string, focusDetail?: boolean) => void;
}) {
  const { t } = useTranslation();
  const refs = useRef<Record<string, HTMLLIElement | null>>({});
  const onKey = (e: KeyboardEvent<HTMLLIElement>, i: number) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const next =
        e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : Math.min(items.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
      const s = items[next];
      if (s) {
        onSelect(s.submissionId);
        refs.current[s.submissionId]?.focus();
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(items[i]!.submissionId, true);
    }
  };
  const focusable = items.some((s) => s.submissionId === selectedId) ? selectedId : items[0]?.submissionId;
  return (
    <ul role="listbox" aria-label={t('assignments.grading.listLabel')} aria-describedby="grading-list-hint" className="flex flex-col gap-1">
      {items.map((s, i) => {
        const selected = s.submissionId === selectedId;
        return (
          <li
            key={s.submissionId}
            ref={(el) => {
              refs.current[s.submissionId] = el;
            }}
            role="option"
            aria-selected={selected}
            tabIndex={s.submissionId === focusable ? 0 : -1}
            onClick={() => onSelect(s.submissionId, true)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              'flex min-h-16 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
              selected ? 'bg-primary-subtle' : 'hover:bg-muted',
            )}
          >
            <Avatar name={s.studentName} size={36} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-body-sm font-bold">{s.studentName}</span>
              <span className="flex flex-wrap items-center gap-1.5">
                <StatusChip status={gradingStatus(s)} />
                {s.grade != null && (
                  <span className="text-caption font-semibold tabular-nums">
                    {formatNumber(s.grade)} / {formatNumber(s.maxGrade)}
                  </span>
                )}
              </span>
              {s.submittedAt && gradingStatus(s) !== 'notSubmitted' && (
                <span className="text-caption text-muted-foreground tabular-nums">
                  {t('assignments.grading.submittedAt', { date: formatShortDate(s.submittedAt), time: formatTime(s.submittedAt) })}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function GradeForm({
  a,
  s,
  hasNext,
  onSaved,
}: {
  a: AssignmentView;
  s: Item;
  hasNext: boolean;
  onSaved: (next: boolean) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const desktop = getRuntime().client === 'desktop';
  const [grade, setGrade] = useState(s.grade != null ? formatNumber(s.grade) : '');
  const [feedback, setFeedback] = useState(s.feedback ?? '');
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const gradeRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef(false);

  const mutation = useMutation({
    mutationFn: (value: number) => endpoints.gradeSubmission(s.submissionId, { grade: value, feedback }),
    onSuccess: async (res) => {
      toast.success(
        res.sync === 'pending'
          ? t('assignments.grading.savedOffline', { name: s.studentName })
          : t('assignments.grading.saved', { name: s.studentName }),
      );
      await qc.invalidateQueries({ queryKey: qk.gradingAll });
      await qc.invalidateQueries({ queryKey: qk.assignmentsAll });
      if (desktop) await qc.invalidateQueries({ queryKey: qk.sync });
      onSaved(nextRef.current);
    },
    onError: () => setFormError(t('assignments.grading.saveError')),
  });

  const submit = (e?: FormEvent, next = false) => {
    e?.preventDefault();
    setFormError(null);
    const v = parseDecimal(grade);
    if (Number.isNaN(v) || v < 0 || v > s.maxGrade) {
      setError(t('assignments.grading.gradeError', { max: formatNumber(s.maxGrade) }));
      gradeRef.current?.focus();
      return;
    }
    setError(null);
    nextRef.current = next;
    mutation.mutate(v);
  };

  return (
    // Enter in the grade field saves and moves to the next submission.
    <form noValidate onSubmit={(e) => submit(e, hasNext)} className="flex flex-col gap-4">
      <TextField
        ref={gradeRef}
        label={t('assignments.grading.grade')}
        inputMode="decimal"
        autoComplete="off"
        value={grade}
        onChange={(e) => {
          setGrade(e.target.value);
          if (error) setError(null);
        }}
        error={error}
        className="pe-16 tabular-nums"
        trailing={
          <span aria-hidden="true" className="pe-4 text-body-sm font-semibold text-muted-foreground">
            {t('assignments.grading.gradeSuffix', { max: formatNumber(s.maxGrade) })}
          </span>
        }
        aria-label={`${t('assignments.grading.grade')} ${t('assignments.grading.gradeSuffix', { max: formatNumber(s.maxGrade) })}`}
      />
      <TextArea
        label={t('assignments.grading.feedback')}
        placeholder={t('assignments.grading.feedbackPlaceholder')}
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
        rows={5}
      />
      {formError && <p role="alert" className="text-caption font-semibold text-destructive">{formError}</p>}
      <div className="flex flex-col gap-2">
        <Button variant="secondary" disabled={mutation.isPending} onClick={() => submit(undefined, false)}>
          {mutation.isPending && !nextRef.current ? <Spinner size={18} /> : <Icon icon={FloppyDiskIcon} size={18} />}
          {t('assignments.grading.save')}
        </Button>
        {hasNext && (
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {t('assignments.grading.saveNext')}
            <Icon icon={ArrowRight01Icon} size={18} />
          </Button>
        )}
      </div>
    </form>
  );
}

/**
 * "Modifier le devoir" (ADR-015), for the course's teachers: the editor is keyed
 * by course module (from the assignment, or found by name in the course outline).
 */
function EditAssignmentLink({ a }: { a: AssignmentView }) {
  const { t } = useTranslation();
  const course = useCourse(a.courseId).data;
  if (!course?.canEdit) return null;
  const moduleId =
    a.moduleId ?? course.sections.flatMap((s) => s.modules).find((m) => m.modType === 'assign' && m.name === a.name)?.id ?? null;
  if (!moduleId) return null;
  return (
    <Link
      to={`/courses/${encodeURIComponent(a.courseId)}/assignments/${encodeURIComponent(moduleId)}/edit?from=assignment`}
      className={buttonVariants({ variant: 'outline', size: 'sm' })}
    >
      <Icon icon={PencilEdit02Icon} size={18} />
      {t('assignments.detail.edit')}
    </Link>
  );
}

export function GradingView({ a }: { a: AssignmentView }) {
  const myId = useUser().moodleUserId;
  const { t } = useTranslation();
  const { state: sync } = useSync();
  const q = useGradingQueue(a.id);
  const [filter, setFilter] = useState<Filter>('all');
  // Start on what needs grading (once, when the queue arrives).
  const filterInit = useRef(false);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const backRef = useRef<HTMLButtonElement>(null);

  const all = useMemo(() => q.data ?? [], [q.data]);
  const counts = useMemo(
    () => ({
      all: all.length,
      toGrade: all.filter((s) => matches(s, 'toGrade')).length,
      graded: all.filter((s) => matches(s, 'graded')).length,
      notSubmitted: all.filter((s) => matches(s, 'notSubmitted')).length,
    }),
    [all],
  );
  useEffect(() => {
    if (filterInit.current || !q.data) return;
    filterInit.current = true;
    if (counts.toGrade > 0) setFilter('toGrade');
  }, [q.data, counts.toGrade]);
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    // The open submission stays listed even once it leaves the filter (just graded).
    return all.filter((s) => (matches(s, filter) || s.submissionId === selectedId) && (!needle || s.studentName.toLowerCase().includes(needle)));
  }, [all, filter, search, selectedId]);

  // Default selection: first submission to grade.
  useEffect(() => {
    if (!selectedId && all.length) setSelectedId((all.find((s) => matches(s, 'toGrade')) ?? all[0])!.submissionId);
  }, [all, selectedId]);

  const selected = all.find((s) => s.submissionId === selectedId) ?? null;
  const idx = shown.findIndex((s) => s.submissionId === selectedId);
  const nextItem = idx >= 0 ? (shown.slice(idx + 1).find((s) => gradingStatus(s) !== 'notSubmitted') ?? null) : null;

  // Where the panes start on the page (not the sticky pane itself: once stuck
  // its rect no longer says where it began).
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const fit = () => grid.style.setProperty('--pane-top', `${Math.round(grid.getBoundingClientRect().top + window.scrollY)}px`);
    fit();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    ro?.observe(document.body);
    window.addEventListener('resize', fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, []);

  const select = (id: string, focusDetail = false) => {
    setSelectedId(id);
    if (focusDetail) {
      setShowDetail(true);
      setTimeout(() => {
        // Phone: move focus into the detail view that replaced the list.
        if (window.matchMedia?.('(max-width: 1023px)').matches) backRef.current?.focus();
      }, 0);
    }
  };

  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DueLine iso={a.dueDate} />
        <EditAssignmentLink a={a} />
      </div>
      {sync.phase === 'offline' && <OfflineBanner savedAt={sync.lastSyncedAt} />}
      <div ref={gridRef} className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-[20rem_minmax(0,1fr)_18rem]">
        {/* Pane 1: list */}
        {/* lg+: the list pane ends just above the bottom of the window (its height
            comes from where the grid starts, --pane-top) and scrolls on its own,
            so a long class list never scrolls the whole page. Sticky in case the
            preview makes the page scroll. */}
        <Panel
          aria-labelledby="grading-list-title"
          className={cn(
            'flex flex-col gap-3 p-4 sm:p-4 lg:sticky lg:top-5 lg:max-h-[max(20rem,calc(100dvh-var(--pane-top,1.25rem)-1.25rem))] lg:self-start',
            showDetail && 'hidden lg:flex',
          )}
        >
          <h2 id="grading-list-title" className="shrink-0 text-section">
            {t('assignments.grading.submissions')}
          </h2>
          {/* 2×2 grid, never shrunk: in the height-capped pane a wrapping flex
              row was squeezed and its second line slid under the search box. */}
          <Segmented<Filter>
            label={t('assignments.grading.filterLabel')}
            value={filter}
            onChange={setFilter}
            className="grid shrink-0 grid-cols-2 rounded-2xl"
            options={[
              { value: 'all', label: t('assignments.grading.filterAll', { count: counts.all }) },
              { value: 'toGrade', label: t('assignments.grading.filterToGrade', { count: counts.toGrade }) },
              { value: 'graded', label: t('assignments.grading.filterGraded', { count: counts.graded }) },
              { value: 'notSubmitted', label: t('assignments.grading.filterNotSubmitted', { count: counts.notSubmitted }) },
            ]}
          />
          <TextField
            containerClassName="shrink-0"
            label={t('assignments.grading.search')}
            hideLabel
            type="search"
            placeholder={t('assignments.grading.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            trailing={
              <span className="inline-flex size-11 items-center justify-center text-muted-foreground">
                <Icon icon={Search01Icon} />
              </span>
            }
          />
          <p id="grading-list-hint" className="sr-only">
            {t('assignments.grading.listHint')}
          </p>
          <div data-testid="grading-list-scroll" className="lg:-mx-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:px-1">
            {q.isPending ? (
              <div className="flex flex-col gap-2">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : q.isError ? (
              <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />
            ) : all.length === 0 ? (
              <EmptyState icon={AssignmentsIcon} title={t('assignments.grading.empty')} className="py-6" />
            ) : shown.length === 0 ? (
              <p className="py-4 text-body-sm text-muted-foreground">{t('assignments.grading.noMatch')}</p>
            ) : (
              <SubmissionList items={shown} selectedId={selectedId} onSelect={select} />
            )}
          </div>
        </Panel>

        {/* Panes 2 + 3: preview and evaluation */}
        <div className={cn('contents', !showDetail && 'max-lg:hidden')}>
          <Panel aria-labelledby={selected || !q.isPending ? 'grading-preview-title' : undefined} className="flex min-w-0 flex-col gap-4 lg:self-start">
            <Button ref={backRef} variant="ghost" onClick={() => setShowDetail(false)} className="self-start lg:hidden">
              <Icon icon={ArrowLeft01Icon} size={18} />
              {t('assignments.grading.backToList')}
            </Button>
            {!selected ? (
              q.isPending ? (
                <Skeleton className="h-40" />
              ) : (
                <p id="grading-preview-title" className="text-body-sm text-muted-foreground">
                  {t('assignments.grading.selectPrompt')}
                </p>
              )
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <Avatar name={selected.studentName} size={44} />
                  <div className="flex min-w-0 flex-col gap-1">
                    <h2 id="grading-preview-title" className="truncate text-section">
                      {t('assignments.grading.preview', { name: selected.studentName })}
                    </h2>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <StatusChip status={gradingStatus(selected)} />
                    </span>
                  </div>
                </div>
                <WriteToLink
                  conversationKey={dmConversationKey(myId, selected.studentMoodleUserId)}
                  name={selected.studentName}
                  variant="outline"
                  className="self-start"
                />
                {gradingStatus(selected) === 'notSubmitted' ? (
                  <p className="text-body-sm text-muted-foreground">{t('assignments.grading.noContent')}</p>
                ) : selected.submissionText ? (
                  <div className="flex flex-col gap-1.5">
                    <h3 className="text-caption font-semibold">{t('assignments.grading.onlineText')}</h3>
                    <div className="prose-moodle rounded-xl border border-border p-4" dangerouslySetInnerHTML={{ __html: sanitizeHtml(selected.submissionText) }} />
                  </div>
                ) : (
                  <p className="text-body-sm text-muted-foreground">{t('assignments.submission.noText')}</p>
                )}
                {gradingStatus(selected) !== 'notSubmitted' && selected.files.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <h3 className="text-caption font-semibold">{t('assignments.grading.files')}</h3>
                    <ul className="flex flex-col gap-1">
                      {selected.files.map((f, i) => (
                        <FileRow key={f.id ?? `${f.filename}-${i}`} file={f} pending={f.pending} />
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </Panel>

          <Panel aria-labelledby="grading-form-title" className="flex flex-col gap-4 lg:self-start">
            <h2 id="grading-form-title" className="text-section">
              {t('assignments.grading.title')}
            </h2>
            {selected && gradingStatus(selected) !== 'notSubmitted' ? (
              <GradeForm
                key={selected.submissionId}
                a={a}
                s={selected}
                hasNext={!!nextItem}
                onSaved={(goNext) => {
                  if (goNext && nextItem) setSelectedId(nextItem.submissionId);
                }}
              />
            ) : (
              <p className="text-body-sm text-muted-foreground">
                {selected ? t('assignments.grading.noContent') : t('assignments.grading.selectPrompt')}
              </p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
