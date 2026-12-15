/**
 * Course list (spec §5.4): filter (honours `?q=` from the global search),
 * status segmented control, sort, grid/list view. Desktop shows device
 * availability and download actions; web hides them.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { UserRole, type MediaFileDto } from '@mc/types';
import {
  Add01Icon,
  ArrowUpRight01Icon,
  Book02Icon,
  Delete02Icon,
  Download04Icon,
  GridViewIcon,
  LibraryIcon,
  ListViewIcon,
  MoreVerticalIcon,
  Search01Icon,
  Sorting01Icon,
} from '@hugeicons/core-free-icons';
import type { CourseListItem } from '../../api/types.ts';
import { useCourses, useFiles } from '../../api/queries.ts';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { CourseCard, OfflinePill } from '../../components/course-card.tsx';
import { Button, buttonVariants } from '../../components/ui/button.tsx';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { SelectField } from '../../components/ui/field.tsx';
import { SearchInput } from './SearchInput.tsx';
import { CreateCourseDialog } from '../admin/CreateCourseDialog.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Panel, ProgressBar, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { Menu, MenuContent, MenuItem, MenuTrigger, Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, LoadingHint, OfflineBanner } from '../../components/ui/states.tsx';
import { offlineByCourse, type CourseOffline } from '../../lib/domain.ts';
import { useDownloads } from '../../lib/downloads.tsx';
import { formatPercent } from '../../lib/format.ts';
import { moodleUrl } from '../../lib/moodle-url.ts';
import { cn, tintFor, TINT_CLASSES } from '../../lib/utils.ts';
import { getCapabilities } from '../../runtime.ts';
import { useSync } from '../../sync/SyncProvider.tsx';

type Status = 'all' | 'active' | 'done';
type Sort = 'recent' | 'name' | 'progress';
type View = 'grid' | 'list';

const VIEW_KEY = 'mc:courses-view';

function isDone(c: CourseListItem, now = new Date()) {
  return !!c.endDate && new Date(c.endDate) < now;
}

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function CourseListPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [status, setStatus] = useState<Status>('all');
  const [sort, setSort] = useState<Sort>('recent');
  const [view, setViewState] = useState<View>(readView);
  const courses = useCourses();
  const files = useFiles();
  const downloads = useDownloads();
  const { state: sync, online, syncDisabledReason } = useSync();
  const caps = getCapabilities();
  // ADR-013: students browse the other courses and ask to join them.
  const { user } = useAuth();
  const catalogueLink = user?.role === UserRole.STUDENT && (
    <Link to="/courses/catalogue" className={buttonVariants({ variant: 'outline', className: 'bg-card' })}>
      <Icon icon={LibraryIcon} size={18} />
      {t('registration.catalogue.open')}
    </Link>
  );
  // ADR-012 (amended): the Superadmin creates courses in the admin console (and picks
  // their teachers); a teacher creates their own course right here.
  const [creating, setCreating] = useState(false);
  const createCourseLink =
    user?.role === UserRole.SUPERADMIN ? (
      <Link to="/admin/courses?create=1" className={buttonVariants({ variant: 'primary' })}>
        <Icon icon={Add01Icon} size={18} />
        {t('dashboard.admin.createCourse')}
      </Link>
    ) : (
      user?.role === UserRole.TEACHER && (
        <Button onClick={() => setCreating(true)} disabled={!online} title={online ? undefined : t('courses.list.createOffline')}>
          <Icon icon={Add01Icon} size={18} />
          {t('dashboard.admin.createCourse')}
        </Button>
      )
    );
  const headerAction = catalogueLink || createCourseLink;

  const setView = (v: View) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };
  const setQ = (value: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set('q', value);
        else next.delete('q');
        return next;
      },
      { replace: true },
    );

  const all = useMemo(() => courses.data ?? [], [courses.data]);
  usePageTitle(t('courses.title'), courses.isSuccess ? t('courses.list.subtitle', { count: all.length }) : undefined);

  const offline = useMemo(() => (caps.deviceStorage && files.data ? offlineByCourse(files.data) : null), [caps.deviceStorage, files.data]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = all.filter((c) => {
      if (status === 'active' && isDone(c)) return false;
      if (status === 'done' && !isDone(c)) return false;
      if (!needle) return true;
      return c.title.toLowerCase().includes(needle) || (c.shortName ?? '').toLowerCase().includes(needle);
    });
    const byName = (a: CourseListItem, b: CourseListItem) => a.title.localeCompare(b.title, 'fr');
    if (sort === 'name') list.sort(byName);
    else if (sort === 'progress') list.sort((a, b) => (b.progress ?? -1) - (a.progress ?? -1) || byName(a, b));
    else list.sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? '') || byName(a, b));
    return list;
  }, [all, q, status, sort]);

  const filesOf = (courseId: string): MediaFileDto[] => (files.data ?? []).filter((f) => f.courseId === courseId);
  const downloadCourse = async (c: CourseListItem) => {
    const ids = filesOf(c.id)
      .filter((f) => !f.downloaded)
      .map((f) => f.id);
    await downloads.download(ids);
    toast.success(t('courses.list.downloaded'));
  };
  const removeCourse = async (c: CourseListItem) => {
    for (const f of filesOf(c.id).filter((x) => x.downloaded)) await downloads.remove(f.id);
    toast.success(t('courses.list.removed'));
  };

  const filtered = q.trim() !== '' || status !== 'all';

  return (
    <>
      {sync.phase === 'offline' && <OfflineBanner savedAt={sync.lastSyncedAt} />}
      {user?.role === UserRole.TEACHER && <CreateCourseDialog mode="teacher" open={creating} onOpenChange={setCreating} />}

      <div role="group" aria-label={t('courses.list.toolbar')} className="flex flex-wrap items-end gap-3">
        <SearchInput label={t('courses.list.filter')} value={q} onChange={setQ} className="w-full sm:w-72" />
        <Segmented<Status>
          label={t('courses.list.status')}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: t('courses.list.statusAll') },
            { value: 'active', label: t('courses.list.statusActive') },
            { value: 'done', label: t('courses.list.statusDone') },
          ]}
        />
        <SelectField
          label={t('courses.list.sort')}
          hideLabel
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          leading={<Icon icon={Sorting01Icon} size={18} />}
          containerClassName="min-w-52"
        >
          <option value="recent">{t('courses.list.sortRecent')}</option>
          <option value="name">{t('courses.list.sortName')}</option>
          <option value="progress">{t('courses.list.sortProgress')}</option>
        </SelectField>
        <Segmented<View>
          label={t('common.view.label')}
          value={view}
          onChange={setView}
          className="ms-auto"
          options={[
            { value: 'grid', label: <span className="sr-only">{t('common.view.grid')}</span>, icon: GridViewIcon, ariaLabel: t('common.view.grid') },
            { value: 'list', label: <span className="sr-only">{t('common.view.list')}</span>, icon: ListViewIcon, ariaLabel: t('common.view.list') },
          ]}
        />
        {headerAction}
      </div>

      {courses.isPending ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4 md:gap-5">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-44" />
          ))}
          <LoadingHint />
        </div>
      ) : courses.isError ? (
        <ErrorPanel error={courses.error} onRetry={() => void courses.refetch()} />
      ) : all.length === 0 ? (
        <Panel>
          <EmptyState icon={Book02Icon} title={t('courses.list.emptyTitle')} body={t('courses.list.empty')} action={headerAction || undefined} />
        </Panel>
      ) : shown.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Search01Icon}
            title={q.trim() ? t('courses.list.noMatch', { q: q.trim() }) : t('courses.list.noMatchStatus')}
            action={
              filtered && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setQ('');
                    setStatus('all');
                  }}
                >
                  {t('common.clearFilter')}
                </Button>
              )
            }
          />
        </Panel>
      ) : view === 'grid' ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4 md:gap-5">
          {shown.map((c) => {
            const off = offline?.get(c.id) ?? null;
            const ids = filesOf(c.id).map((f) => f.id);
            return (
              <li key={c.id} className="flex">
                <CourseCard
                  course={c}
                  offline={off}
                  onDownload={caps.deviceStorage ? () => void downloadCourse(c) : undefined}
                  downloading={downloads.isBusy(ids)}
                  downloadDisabledReason={online ? null : (syncDisabledReason ?? t('common.unavailableOffline'))}
                  unavailable={!online && !!off && off.state === 'none'}
                  className="w-full"
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <Panel className="p-2 sm:p-3">
          <ul className="flex flex-col divide-y divide-border">
            {shown.map((c) => (
              <CourseRow
                key={c.id}
                course={c}
                offline={offline?.get(c.id) ?? null}
                online={online}
                deviceStorage={caps.deviceStorage}
                busy={downloads.isBusy(filesOf(c.id).map((f) => f.id))}
                onDownload={() => void downloadCourse(c)}
                onRemove={() => void removeCourse(c)}
              />
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

function CourseRow({
  course,
  offline,
  online,
  deviceStorage,
  busy,
  onDownload,
  onRemove,
}: {
  course: CourseListItem;
  offline: CourseOffline | null;
  online: boolean;
  deviceStorage: boolean;
  busy: boolean;
  onDownload: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const tint = TINT_CLASSES[tintFor(course.id)];
  const unavailable = !online && !!offline && offline.state === 'none';
  const browserUrl = course.serverId != null ? moodleUrl(`/course/view.php?id=${course.serverId}`) : null;

  const title = unavailable ? (
    <Tooltip content={t('courses.card.notAvailableOffline')}>
      <span role="link" aria-disabled="true" tabIndex={0} className="cursor-not-allowed truncate text-body font-bold text-muted-foreground">
        {course.title}
        <span className="sr-only"> — {t('courses.card.notAvailableOffline')}</span>
      </span>
    </Tooltip>
  ) : (
    <Link to={`/courses/${course.id}`} className="truncate text-body font-bold text-foreground hover:text-primary hover:underline">
      {course.title}
    </Link>
  );

  return (
    <li className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-1 px-2 py-2.5 sm:flex-nowrap">
      <span className="flex w-24 shrink-0 items-center gap-2">
        <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', tint.fill)} />
        <span className={cn('truncate text-micro font-bold', tint.text)}>{course.shortName}</span>
      </span>
      <span className="flex min-w-0 flex-1 basis-40 flex-col">
        {title}
        {course.teachers && course.teachers.length > 0 && (
          <span className="truncate text-caption text-muted-foreground">{t('courses.card.teachers', { names: [...new Set(course.teachers)].join(', ') })}</span>
        )}
      </span>
      {course.progress != null && (
        <span className="flex w-40 shrink-0 items-center gap-2">
          <ProgressBar value={course.progress} label={t('courses.card.progress', { name: course.title })} fillClassName={tint.fill} />
          <span className="w-11 text-end text-caption font-bold tabular-nums">{formatPercent(course.progress)}</span>
        </span>
      )}
      {offline && (
        <span className="hidden w-64 shrink-0 lg:flex [&>span]:bg-muted">
          <OfflinePill offline={offline} />
        </span>
      )}
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t('courses.list.rowActions', { name: course.title })} className="ms-auto shrink-0">
            <Icon icon={MoreVerticalIcon} />
          </Button>
        </MenuTrigger>
        <MenuContent>
          {deviceStorage && offline && offline.state !== 'downloaded' && (
            <MenuItem icon={Download04Icon} disabled={!online || busy} onSelect={onDownload}>
              {t('courses.list.download')}
            </MenuItem>
          )}
          {deviceStorage && offline && offline.state !== 'none' && (
            <MenuItem icon={Delete02Icon} destructive onSelect={onRemove}>
              {t('courses.list.removeFromDevice')}
            </MenuItem>
          )}
          <MenuItem
            icon={ArrowUpRight01Icon}
            disabled={!online || !browserUrl}
            onSelect={() => browserUrl && window.open(browserUrl, '_blank', 'noopener,noreferrer')}
          >
            {t('courses.list.openInBrowser')}
            {!online && <span className="sr-only"> — {t('common.unavailableOffline')}</span>}
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}
