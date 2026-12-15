/**
 * "À faire": one list of everything that needs the user, each with ONE action.
 *  - student: assignments still to hand in, quizzes not finished, unread messages
 *  - teacher: assignments with submissions to grade, enrolment requests per
 *    course (ADR-014, to the Demandes page filtered on the course), unread messages
 * The first thing to look at after signing in (round 3 UX).
 */
import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight01Icon,
  AssignmentsIcon,
  BubbleChatIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Quiz01Icon,
  TaskEdit01Icon,
  UserAdd01Icon,
} from '@hugeicons/core-free-icons';
import { useAssignments, useConversations, useEnrolmentReview, useQuizzes } from '../../api/queries.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { assignmentStatus, isOpenStatus } from '../../lib/domain.ts';
import { daysUntil, formatLongDate, formatTime, hoursUntil } from '../../lib/format.ts';
import { quizStatus } from '../quizzes/shared.tsx';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { Chip, Panel, PanelHeader, Skeleton } from '../../components/ui/misc.tsx';
import { ErrorPanel } from '../../components/ui/states.tsx';
import { cn } from '../../lib/utils.ts';
import { prefetchPath } from '../../app/prefetch.ts';

interface TodoItem {
  key: string;
  to: string;
  icon: IconSvg;
  title: string;
  meta: string;
  /** Sort key: sooner first; undated items last. */
  when: number;
  urgent?: string | null;
  action: string;
}

const MAX = 6;

export function TodoPanel({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { isTeacher } = useAuth();
  const assignments = useAssignments();
  const quizzes = useQuizzes();
  const conversations = useConversations();
  const { online } = useSync();
  // Same query (and cache) as the sidebar badge.
  const requests = useEnrolmentReview(null, isTeacher && online);

  const items = useMemo<TodoItem[]>(() => {
    const out: TodoItem[] = [];
    const now = Date.now();
    for (const a of assignments.data ?? []) {
      const course = a.courseShortName ?? a.courseTitle;
      if (isTeacher) {
        const n = a.counts?.toGrade ?? 0;
        if (n > 0) {
          out.push({
            key: `g-${a.id}`, to: `/assignments/${a.id}`, icon: TaskEdit01Icon, title: a.name,
            meta: t('dashboard.todo.gradeMeta', { course, count: n }), when: a.dueDate ? Date.parse(a.dueDate) : Infinity,
            action: t('dashboard.todo.actionGrade'),
          });
        }
        continue;
      }
      const s = assignmentStatus(a);
      if (!isOpenStatus(s)) continue;
      // Past the cut-off date nothing can be handed in any more.
      if (a.cutoffDate && Date.parse(a.cutoffDate) < now) continue;
      const due = a.dueDate ? Date.parse(a.dueDate) : Infinity;
      const overdue = s === 'overdue';
      const soon = a.dueDate && !overdue && hoursUntil(a.dueDate) <= 48;
      out.push({
        key: `a-${a.id}`, to: `/assignments/${a.id}`, icon: AssignmentsIcon, title: a.name,
        meta: a.dueDate
          ? t('dashboard.todo.dueMeta', { course, date: formatLongDate(a.dueDate), time: formatTime(a.dueDate) })
          : t('dashboard.todo.noDueMeta', { course }),
        when: due,
        urgent: overdue ? t('common.overdue') : soon ? (daysUntil(a.dueDate!) <= 0 ? t('common.dueToday') : t('common.dueIn', { count: daysUntil(a.dueDate!) })) : null,
        action: s === 'draft' ? t('dashboard.todo.actionContinue') : t('dashboard.todo.actionSubmit'),
      });
    }
    if (!isTeacher) {
      for (const q of quizzes.data ?? []) {
        const st = quizStatus(q.attempt);
        if (st !== 'notStarted' && st !== 'inProgress' && st !== 'conflict') continue;
        if (q.timeClose && Date.parse(q.timeClose) < now) continue;
        out.push({
          key: `q-${q.id}`, to: `/quizzes/${q.id}`, icon: Quiz01Icon, title: q.name,
          meta: t('dashboard.todo.quizMeta', { course: q.courseTitle }),
          when: q.timeClose ? Date.parse(q.timeClose) : Infinity,
          action: st === 'notStarted' ? t('dashboard.todo.actionQuiz') : t('dashboard.todo.actionContinue'),
        });
      }
    }
    if (isTeacher) {
      const byCourse = new Map<number, { course: string; count: number; oldest: number; names: string[] }>();
      for (const r of requests.data ?? []) {
        const e = byCourse.get(r.moodleCourseId) ?? { course: r.courseShortName ?? r.courseName, count: 0, oldest: Infinity, names: [] };
        e.count += 1;
        e.oldest = Math.min(e.oldest, Date.parse(r.createdAt) || Infinity);
        e.names.push(r.requester.name);
        byCourse.set(r.moodleCourseId, e);
      }
      for (const [moodleId, e] of byCourse) {
        out.push({
          key: `r-${moodleId}`, to: `/demandes?course=${moodleId}`, icon: UserAdd01Icon,
          title: t('dashboard.todo.requestsTitle', { count: e.count, course: e.course }),
          meta: e.names.join(', '), when: e.oldest, action: t('dashboard.todo.actionReview'),
        });
      }
    }
    for (const c of conversations.data ?? []) {
      const n = c.unreadCount ?? 0;
      if (n <= 0) continue;
      out.push({
        key: `m-${c.key}`, to: `/messages/${encodeURIComponent(c.key)}`, icon: BubbleChatIcon,
        title: t('dashboard.todo.messageTitle', { name: c.otherName }),
        meta: c.lastMessage?.body ?? t('dashboard.todo.messageMeta', { count: n }),
        when: Date.parse(c.lastMessage?.sentAt ?? '') || Infinity, action: t('dashboard.todo.actionRead'),
      });
    }
    return out.sort((x, y) => x.when - y.when);
  }, [assignments.data, quizzes.data, conversations.data, requests.data, isTeacher, t]);

  const loading = assignments.isPending || (!isTeacher && quizzes.isPending);
  let body: ReactNode;
  if (loading) {
    body = (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-16" />
        ))}
      </div>
    );
  } else if (assignments.isError) {
    body = <ErrorPanel error={assignments.error} onRetry={() => void assignments.refetch()} />;
  } else if (items.length === 0) {
    body = (
      <p className="flex items-center gap-2.5 rounded-xl bg-success-subtle p-4 text-body-sm font-semibold text-success-subtle-foreground">
        <Icon icon={CheckmarkCircle02Icon} className="shrink-0" />
        {t('dashboard.todo.empty')}
      </p>
    );
  } else {
    body = (
      <ul className="flex flex-col gap-1.5">
        {items.slice(0, MAX).map((it) => (
          <li key={it.key}>
            <Link
              to={it.to}
              onMouseEnter={() => prefetchPath(it.to)}
              onFocus={() => prefetchPath(it.to)}
              className="-mx-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 rounded-xl p-2 hover:bg-muted sm:grid-cols-[auto_1fr_auto]"
            >
              <span aria-hidden="true" className="flex size-11 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground">
                <Icon icon={it.icon} />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="line-clamp-2 text-body-sm font-bold">{it.title}</span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="line-clamp-2 text-caption text-muted-foreground">{it.meta}</span>
                  {it.urgent && (
                    <Chip tone="warning" icon={Clock01Icon}>
                      {it.urgent}
                    </Chip>
                  )}
                </span>
              </span>
              <span className={cn('col-start-2 inline-flex min-h-9 items-center gap-1 justify-self-start rounded-full bg-primary px-3.5 text-caption font-bold text-primary-foreground sm:col-start-auto')}>
                {it.action}
                <Icon icon={ArrowRight01Icon} size={16} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Panel aria-labelledby="dash-todo" className={className}>
      <PanelHeader
        id="dash-todo"
        title={t('dashboard.todo.title')}
        action={
          items.length > MAX ? (
            <Link to={isTeacher ? '/assignments' : '/assignments'} className="inline-flex min-h-11 items-center gap-1 text-body-sm font-semibold text-primary hover:underline">
              {t('dashboard.todo.seeAll', { count: items.length })}
              <Icon icon={ArrowRight01Icon} size={16} />
            </Link>
          ) : undefined
        }
      />
      {body}
    </Panel>
  );
}
