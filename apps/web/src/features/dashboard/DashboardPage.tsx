/**
 * Dashboard (spec §5.3): two-row bento. Student and teacher variants. Each
 * card handles its own loading / error, so one failure never blanks the page.
 */
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight01Icon,
  Book02Icon,
  Calendar03Icon,
  ChartColumnIcon,
  Clock01Icon,
  CloudDownloadIcon,
  CloudUploadIcon,
  TaskEdit01Icon,
  AssignmentsIcon,
  BubbleChatIcon,
} from '@hugeicons/core-free-icons';
import type { AssignmentView, CourseListItem } from '../../api/types.ts';
import { useAssignments, useConversations, useCourses, useFiles, useGrades } from '../../api/queries.ts';
import { useAuth, useUser } from '../../auth/AuthProvider.tsx';
import { UserRole } from '@mc/types';
import { TodoPanel } from './TodoPanel.tsx';
import { AdminHome } from './AdminHome.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { CourseCard } from '../../components/course-card.tsx';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { buttonVariants } from '../../components/ui/button.tsx';
import { Avatar, Chip, Panel, PanelHeader, ProgressBar, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel, LoadingHint, OfflineBanner } from '../../components/ui/states.tsx';
import { assignmentStatus, groupGrades, isOpenStatus, offlineByCourse, overallAverage } from '../../lib/domain.ts';
import { daysUntil, formatMonthShort, formatNumber, formatPercent, formatTime, hoursUntil } from '../../lib/format.ts';
import { getCapabilities } from '../../runtime.ts';
import { useDownloads } from '../../lib/downloads.tsx';
import { cn, firstName, TINT_CLASSES, type Tint } from '../../lib/utils.ts';

function isActive(c: CourseListItem, now = new Date()) {
  return !c.endDate || new Date(c.endDate) >= now;
}

function StatTile({ value, label, icon, tint, loading }: { value: string; label: string; icon: IconSvg; tint: Tint; loading?: boolean }) {
  const tc = TINT_CLASSES[tint];
  return (
    <div className={cn('flex min-h-[6.5rem] flex-col justify-between gap-2 rounded-2xl p-4', tc.bg)}>
      <div className="flex items-start justify-between gap-2">
        {loading ? <Skeleton className="h-8 w-14 bg-card" /> : <span className="text-stat tabular-nums">{value}</span>}
        <Icon icon={icon} className={cn('shrink-0', tc.text)} />
      </div>
      <span className="text-caption font-semibold">{label}</span>
    </div>
  );
}

function MessagesPreview() {
  const { t } = useTranslation();
  const conversations = useConversations();
  const first = conversations.data?.[0];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="dash-messages" className="text-section">{t('dashboard.messages')}</h2>
        <Link to="/messages" className="inline-flex min-h-11 items-center gap-1 text-body-sm font-semibold text-primary hover:underline">
          {t('dashboard.openMessages')}
          <Icon icon={ArrowRight01Icon} size={16} />
        </Link>
      </div>
      {conversations.isPending ? (
        <Skeleton className="h-16" />
      ) : conversations.isError ? (
        <ErrorPanel error={conversations.error} onRetry={() => void conversations.refetch()} />
      ) : first?.lastMessage ? (
        <Link
          to={`/messages/${encodeURIComponent(first.key)}`}
          className="-mx-2 flex items-start gap-3 rounded-xl p-2 hover:bg-muted"
        >
          <Avatar name={first.otherName} size={40} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-body-sm font-bold">{first.otherName}</span>
              <span className="shrink-0 text-micro text-muted-foreground tabular-nums">{formatTime(first.lastMessage.sentAt)}</span>
            </span>
            <span className="line-clamp-2 text-caption text-muted-foreground">{first.lastMessage.body}</span>
          </span>
        </Link>
      ) : (
        <p className="text-body-sm text-muted-foreground">{t('dashboard.noMessages')}</p>
      )}
      {/* Offline sending only exists in the desktop app. */}
      {getCapabilities().deviceStorage && (
        <p className="flex items-start gap-2 text-caption text-muted-foreground">
          <Icon icon={BubbleChatIcon} size={16} className="mt-px shrink-0" />
          {t('dashboard.messagesHint')}
        </p>
      )}
    </div>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const user = useUser();
  const { isTeacher } = useAuth();
  const { state: sync, online, syncDisabledReason } = useSync();
  const caps = getCapabilities();
  const courses = useCourses();
  const assignments = useAssignments();
  const grades = useGrades();
  const files = useFiles();
  const conversations = useConversations();
  const downloads = useDownloads();

  const hour = new Date().getHours();
  const greeting = hour >= 18 ? t('shell.greeting.evening', { name: firstName(user.name) }) : t('shell.greeting.morning', { name: firstName(user.name) });

  const list = assignments.data ?? [];
  const dueThisWeek = list.filter((a) => {
    if (!a.dueDate) return false;
    const d = daysUntil(a.dueDate);
    return d >= 0 && d <= 7 && isOpenStatus(assignmentStatus(a));
  }).length;
  const toGrade = list.reduce((n, a) => n + (a.counts?.toGrade ?? 0), 0);
  const toGradeCourses = new Set(list.filter((a) => (a.counts?.toGrade ?? 0) > 0).map((a) => a.courseId)).size;
  const late = list.filter((a) => a.dueDate && new Date(a.dueDate) < new Date()).reduce((n, a) => n + (a.counts?.notSubmitted ?? 0), 0);

  const isAdminRole = user.role === UserRole.ADMIN || user.role === UserRole.SUPERADMIN;
  const subtitle = isAdminRole
    ? t('dashboard.admin.subtitle')
    : assignments.isSuccess
    ? isTeacher
      ? t('dashboard.subtitleTeacher', { count: toGrade, courses: toGradeCourses })
      : dueThisWeek > 0
        ? t('dashboard.subtitleStudent', { count: dueThisWeek })
        : t('dashboard.subtitleStudentNone')
    : undefined;
  usePageTitle(greeting, subtitle);

  const courseList = courses.data ?? [];
  const active = courseList.filter((c) => isActive(c));
    const offline = useMemo(() => (caps.deviceStorage && files.data ? offlineByCourse(files.data) : null), [caps.deviceStorage, files.data]);
  const avg = overallAverage(groupGrades(grades.data ?? []));
  const shown = active.slice(0, 4);

  const fileIdsFor = (courseId: string) => (files.data ?? []).filter((f) => f.courseId === courseId && !f.downloaded).map((f) => f.id);

  // 4th tile: the offline send queue in the desktop app; in a browser (no
  // queue, it would always read 0) the unread messages instead.
  const unread = (conversations.data ?? []).reduce((n, c) => n + (c.unreadCount ?? 0), 0);
  const fourth = caps.deviceStorage
    ? { value: String(sync.pendingCount), label: t('dashboard.stats.pendingSync'), icon: CloudUploadIcon, tint: 'violet' as Tint }
    : { value: String(unread), label: t('dashboard.stats.unread'), icon: BubbleChatIcon, tint: 'violet' as Tint, loading: conversations.isPending };
  const tiles = isTeacher
    ? [
        { value: String(courseList.length), label: t('dashboard.stats.courses'), icon: Book02Icon, tint: 'blue' as Tint, loading: courses.isPending },
        { value: String(toGrade), label: t('dashboard.stats.toGrade'), icon: TaskEdit01Icon, tint: 'orange' as Tint, loading: assignments.isPending },
        { value: String(late), label: t('dashboard.stats.late'), icon: Calendar03Icon, tint: 'green' as Tint, loading: assignments.isPending },
        fourth,
      ]
    : [
        { value: String(active.length), label: t('dashboard.stats.activeCourses'), icon: Book02Icon, tint: 'blue' as Tint, loading: courses.isPending },
        { value: String(dueThisWeek), label: t('dashboard.stats.dueThisWeek'), icon: Calendar03Icon, tint: 'orange' as Tint, loading: assignments.isPending },
        { value: avg != null ? formatNumber(avg, 1) : '—', label: t('dashboard.stats.average'), icon: ChartColumnIcon, tint: 'green' as Tint, loading: grades.isPending },
        fourth,
      ];

  const isAdmin = user.role === UserRole.ADMIN || user.role === UserRole.SUPERADMIN;
  // An admin without courses only needs the admin shortcuts.
  const adminOnly = isAdmin && courses.isSuccess && courseList.length === 0;

  return (
    <>
      {sync.phase === 'offline' && <OfflineBanner savedAt={sync.lastSyncedAt} />}
      {isAdmin && <AdminHome />}

      {!adminOnly && (
        <>
          {/* Row 1: what to do now + key figures */}
          <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-4">
            <TodoPanel className="min-w-0 lg:col-span-2" />
            <section aria-label={t('dashboard.stats.label')} className="grid grid-cols-2 content-start gap-4 md:gap-5 lg:col-span-2">
              {tiles.map((s) => (
                <StatTile key={s.label} {...s} />
              ))}
            </section>
          </div>

          {/* Row 2: courses + messages */}
          <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-3">
            <Panel className="min-w-0 lg:col-span-2" aria-labelledby="dash-courses">
              <PanelHeader
                id="dash-courses"
                title={t('dashboard.myCourses')}
                action={
                  courseList.length > 0 && (
                    <Link to="/courses" className="inline-flex min-h-11 items-center gap-1 text-body-sm font-semibold text-primary hover:underline">
                      {t('dashboard.seeAllCourses', { count: courseList.length })}
                      <Icon icon={ArrowRight01Icon} size={16} />
                    </Link>
                  )
                }
              />
              {courses.isPending ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
                  {Array.from({ length: 4 }, (_, i) => (
                    <Skeleton key={i} className="h-40" />
                  ))}
                  <LoadingHint />
                </div>
              ) : courses.isError ? (
                <ErrorPanel error={courses.error} onRetry={() => void courses.refetch()} />
              ) : courseList.length === 0 ? (
                <EmptyState icon={Book02Icon} title={t('dashboard.emptyCoursesTitle')} body={t('dashboard.emptyCourses')} />
              ) : (
                <ul className="-mx-1 flex snap-x snap-mandatory gap-4 overflow-x-auto px-1 pb-1 md:mx-0 md:grid md:grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] md:overflow-visible md:px-0">
                  {shown.map((c) => {
                    const off = offline?.get(c.id) ?? null;
                    const ids = fileIdsFor(c.id);
                    return (
                      <li key={c.id} className="w-[16rem] shrink-0 snap-start md:w-auto">
                        <CourseCard
                          course={c}
                          offline={off}
                          onDownload={caps.deviceStorage ? () => void downloads.download(ids) : undefined}
                          downloading={downloads.isBusy(ids)}
                          downloadDisabledReason={online ? null : (syncDisabledReason ?? t('common.unavailableOffline'))}
                          unavailable={!online && !!off && off.state === 'none'}
                          className="h-full"
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel aria-labelledby="dash-messages" className="flex flex-col gap-4">
              <MessagesPreview />
            </Panel>
          </div>
        </>
      )}
      {adminOnly && (
        <Panel aria-labelledby="dash-messages" className="flex flex-col gap-4">
          <MessagesPreview />
        </Panel>
      )}
    </>
  );
}
