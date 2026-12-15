/**
 * /assignments — student: "Devoirs" (filter À rendre / Remis / Tous, sorted by
 * due date); teacher: "À corriger" (assignments with submission counts).
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  Add01Icon,
  ArrowRight01Icon,
  AssignmentsIcon,
  Book02Icon,
  Clock01Icon,
  TaskDone01Icon,
  TaskEdit01Icon,
} from '@hugeicons/core-free-icons';
import type { AssignmentView, SubmissionStatus } from '../../api/types.ts';
import { useAssignments, useCourses } from '../../api/queries.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { StatusChip } from '../../components/status-chip.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '../../components/ui/overlay.tsx';
import { Chip, Panel, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel, LoadingHint, OfflineBanner } from '../../components/ui/states.tsx';
import { assignmentStatus, isOpenStatus } from '../../lib/domain.ts';
import { hoursUntil } from '../../lib/format.ts';
import { cn, tintFor, TINT_CLASSES } from '../../lib/utils.ts';
import { dueText, relativeDue } from './shared.tsx';

type Filter = 'open' | 'done' | 'all';

const DONE: SubmissionStatus[] = ['queued', 'submitted', 'graded'];

function byDue(a: AssignmentView, b: AssignmentView) {
  if (!a.dueDate) return b.dueDate ? 1 : 0;
  if (!b.dueDate) return -1;
  return a.dueDate.localeCompare(b.dueDate);
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-20" />
      ))}
      <LoadingHint />
    </div>
  );
}

function StudentRow({ a }: { a: AssignmentView }) {
  const { t } = useTranslation();
  const status = assignmentStatus(a);
  const tint = TINT_CLASSES[tintFor(a.courseId)];
  const soon = a.dueDate && isOpenStatus(status) && hoursUntil(a.dueDate) >= 0 && hoursUntil(a.dueDate) <= 48;
  return (
    <li>
      <Link
        to={`/assignments/${a.id}`}
        className="flex flex-col gap-2 rounded-xl p-3 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:flex-row sm:items-center sm:gap-4"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn('text-micro font-bold', tint.text)}>{a.courseShortName ?? a.courseTitle}</span>
          <span className="text-body-sm font-bold">{a.name}</span>
          <span className="text-caption text-muted-foreground">{dueText(t, a.dueDate)}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2 sm:justify-end">
          {soon && (
            <Chip tone="warning" icon={Clock01Icon}>
              {relativeDue(t, a.dueDate!)}
            </Chip>
          )}
          <StatusChip status={status} />
          <Icon icon={ArrowRight01Icon} className="hidden shrink-0 text-muted-foreground sm:block" />
        </span>
      </Link>
    </li>
  );
}

function StudentList() {
  const { t } = useTranslation();
  const q = useAssignments();
  const { state } = useSync();
  const [filter, setFilter] = useState<Filter>('open');
  const all = useMemo(() => [...(q.data ?? [])].sort(byDue), [q.data]);
  const openCount = all.filter((a) => isOpenStatus(assignmentStatus(a))).length;
  usePageTitle(
    t('assignments.title'),
    q.isSuccess ? (openCount ? t('assignments.list.subtitle', { count: openCount }) : t('assignments.list.subtitleNone')) : undefined,
  );

  const shown = all.filter((a) => {
    const s = assignmentStatus(a);
    if (filter === 'open') return isOpenStatus(s);
    if (filter === 'done') return DONE.includes(s);
    return true;
  });
  const emptyText = { open: t('assignments.list.emptyOpen'), done: t('assignments.list.emptyDone'), all: t('assignments.list.emptyAll') }[filter];

  return (
    <>
      {state.phase === 'offline' && <OfflineBanner savedAt={state.lastSyncedAt} />}
      <Segmented<Filter>
        label={t('assignments.list.filterLabel')}
        value={filter}
        onChange={setFilter}
        className="self-start"
        options={[
          { value: 'open', label: t('assignments.list.filterOpen') },
          { value: 'done', label: t('assignments.list.filterDone') },
          { value: 'all', label: t('assignments.list.filterAll') },
        ]}
      />
      <Panel aria-label={t('assignments.list.listLabel')}>
        {q.isPending ? (
          <ListSkeleton />
        ) : q.isError ? (
          <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />
        ) : shown.length === 0 ? (
          <EmptyState icon={AssignmentsIcon} title={t('assignments.list.emptyTitle')} body={emptyText} />
        ) : (
          <ul className="-m-2 flex flex-col gap-1 divide-y divide-border">
            {shown.map((a) => (
              <StudentRow key={a.id} a={a} />
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

/**
 * Teachers write assignments (ADR-015): straight to the editor when there is
 * one course, otherwise a menu asks which one (same as "Créer un quiz").
 */
function CreateAssignmentButton() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const courses = useCourses().data ?? [];
  if (courses.length === 0) return null;
  const create = (courseId: string) => void navigate(`/courses/${encodeURIComponent(courseId)}/assignments/new?from=assignments`);
  if (courses.length === 1) {
    return (
      <Button onClick={() => create(courses[0]!.id)} className="self-start sm:self-end">
        <Icon icon={Add01Icon} />
        {t('assignments.teacher.create')}
      </Button>
    );
  }
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button className="self-start sm:self-end">
          <Icon icon={Add01Icon} />
          {t('assignments.teacher.create')}
        </Button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuLabel>{t('assignments.teacher.createIn')}</MenuLabel>
        {courses.map((c) => (
          <MenuItem key={c.id} icon={Book02Icon} onSelect={() => create(c.id)}>
            {c.title}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function TeacherList() {
  const { t } = useTranslation();
  const q = useAssignments();
  const { state } = useSync();
  const list = useMemo(
    () => [...(q.data ?? [])].sort((a, b) => (b.counts?.toGrade ?? 0) - (a.counts?.toGrade ?? 0) || byDue(a, b)),
    [q.data],
  );
  const toGrade = list.reduce((n, a) => n + (a.counts?.toGrade ?? 0), 0);
  usePageTitle(
    t('assignments.toGradeTitle'),
    q.isSuccess ? (toGrade ? t('assignments.teacher.subtitle', { count: toGrade }) : t('assignments.teacher.subtitleNone')) : undefined,
  );
  return (
    <>
      {state.phase === 'offline' && <OfflineBanner savedAt={state.lastSyncedAt} />}
      <CreateAssignmentButton />
      <Panel aria-label={t('assignments.teacher.listLabel')}>
        {q.isPending ? (
          <ListSkeleton />
        ) : q.isError ? (
          <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState icon={AssignmentsIcon} title={t('assignments.list.emptyTitle')} body={t('assignments.teacher.empty')} />
        ) : (
          <ul className="-m-2 flex flex-col gap-1 divide-y divide-border">
            {list.map((a) => {
              const c = a.counts;
              const tint = TINT_CLASSES[tintFor(a.courseId)];
              return (
                <li key={a.id}>
                  <Link
                    to={`/assignments/${a.id}`}
                    className="flex flex-col gap-2 rounded-xl p-3 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex-row md:items-center md:gap-4"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className={cn('text-micro font-bold', tint.text)}>{a.courseShortName ?? a.courseTitle}</span>
                      <span className="text-body-sm font-bold">{a.name}</span>
                      <span className="text-caption text-muted-foreground">{dueText(t, a.dueDate)}</span>
                    </span>
                    {c && (
                      <span className="flex flex-wrap items-center gap-2 md:justify-end">
                        <Chip tone={c.toGrade ? 'info' : 'neutral'} icon={TaskEdit01Icon}>
                          {t('assignments.teacher.toGrade', { count: c.toGrade })}
                        </Chip>
                        <Chip tone="primary" icon={TaskDone01Icon}>
                          {t('assignments.teacher.graded', { count: c.graded })}
                        </Chip>
                        <Chip tone="neutral" icon={Clock01Icon}>
                          {t('assignments.teacher.notSubmitted', { count: c.notSubmitted })}
                        </Chip>
                        <Icon icon={ArrowRight01Icon} className="hidden shrink-0 text-muted-foreground md:block" />
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}

export function AssignmentsPage() {
  const { isTeacher } = useAuth();
  return isTeacher ? <TeacherList /> : <StudentList />;
}
