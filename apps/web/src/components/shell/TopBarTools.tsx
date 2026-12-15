import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Notification01Icon, Search01Icon } from '@hugeicons/core-free-icons';
import { Icon } from '../ui/icon.tsx';
import { Button } from '../ui/button.tsx';
import { Dialog, DialogContent, DialogTrigger, Popover, PopoverContent, PopoverTrigger } from '../ui/overlay.tsx';
import { useAssignments, useCourses, useEnrolmentReview, useMyEnrolmentRequests } from '../../api/queries.ts';
import { UserRole } from '@mc/types';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { assignmentStatus, isOpenStatus } from '../../lib/domain.ts';
import { daysUntil, formatLongDate } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';

/** Global course search. Ctrl/Cmd+K focuses it (spec §5 keyboard). */
export function SearchBox({ className, autoFocus, onDone }: { className?: string; autoFocus?: boolean; onDone?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const courses = useCourses();
  // Admins have no courses of their own: the box searches accounts instead.
  const { user } = useAuth();
  const adminSearch = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERADMIN;
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const el = inputRef.current;
        if (el && el.offsetParent !== null) {
          e.preventDefault();
          el.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s || adminSearch) return [];
    return (courses.data ?? [])
      .filter((c) => c.title.toLowerCase().includes(s) || (c.shortName ?? '').toLowerCase().includes(s))
      .slice(0, 6);
  }, [q, courses.data, adminSearch]);

  const go = (path: string) => {
    setOpen(false);
    setQ('');
    onDone?.();
    navigate(path);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const r = results[active];
    if (adminSearch) {
      if (q.trim()) go(`/admin/users?q=${encodeURIComponent(q.trim())}`);
    } else if (r) go(`/courses/${r.id}`);
    else if (q.trim()) go(`/courses?q=${encodeURIComponent(q.trim())}`);
  };

  const showList = open && q.trim().length > 0 && !adminSearch;
  return (
    <form role="search" onSubmit={submit} className={cn('relative', className)}>
      <label htmlFor={`${listId}-input`} className="sr-only">
        {t('shell.search.label')}
      </label>
      <Icon icon={Search01Icon} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input
        ref={inputRef}
        id={`${listId}-input`}
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={adminSearch ? t('shell.search.placeholderAdmin') : t('shell.search.placeholder')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, Math.max(results.length - 1, 0)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="h-[2.875rem] w-full rounded-full border border-border-strong bg-card ps-12 pe-16 text-body-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      />
      <kbd aria-hidden="true" className="pointer-events-none absolute end-4 top-1/2 hidden -translate-y-1/2 rounded-md bg-muted px-1.5 py-0.5 text-micro font-bold text-muted-foreground xl:block">
        {t('shell.search.shortcut')}
      </kbd>
      <ul
        id={listId}
        role="listbox"
        aria-label={t('shell.search.label')}
        hidden={!showList}
        className="absolute inset-x-0 top-full z-40 mt-2 flex flex-col gap-0.5 rounded-lg bg-popover p-1.5 shadow-float dark:border dark:border-border"
      >
        {results.length === 0 ? (
          <li role="option" aria-selected={false} aria-disabled="true" className="px-3 py-2.5 text-body-sm text-muted-foreground">
            {t('shell.search.noResults', { q: q.trim() })}
          </li>
        ) : (
          results.map((c, i) => (
            <li
              key={c.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                go(`/courses/${c.id}`);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn('flex min-h-11 cursor-pointer flex-col justify-center rounded-md px-3 py-1.5', i === active && 'bg-muted')}
            >
              <span className="text-body-sm font-bold">{c.title}</span>
              {c.shortName && <span className="text-caption text-muted-foreground">{c.shortName}</span>}
            </li>
          ))
        )}
      </ul>
    </form>
  );
}

/** Phone / tablet: a search icon button that opens the search in a dialog. */
export function SearchButton({ className }: { className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('shell.search.open')} className={className}>
          <Icon icon={Search01Icon} />
        </Button>
      </DialogTrigger>
      <DialogContent title={t('shell.search.label')} description={t('shell.search.hint')} className="top-6 translate-y-0">
        <SearchBox autoFocus onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * ADR-013 in the bell: teachers see the enrolment requests waiting for them
 * (per course); students see the answers to their requests from the last 14 days.
 */
function useRegistrationNotices(): { key: string; to: string; title: string; detail: string }[] {
  const { t } = useTranslation();
  const { isTeacher, user } = useAuth();
  const isStudent = user?.role === UserRole.STUDENT;
  const canReview = isTeacher || user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERADMIN;
  const review = useEnrolmentReview(null, canReview);
  const mine = useMyEnrolmentRequests(isStudent);
  return useMemo(() => {
    if (canReview) {
      const byCourse = new Map<number, { name: string; count: number }>();
      for (const r of review.data ?? []) {
        const e = byCourse.get(r.moodleCourseId) ?? { name: r.courseShortName ?? r.courseName, count: 0 };
        e.count += 1;
        byCourse.set(r.moodleCourseId, e);
      }
      // ADR-014: straight to the Demandes page, filtered on the course.
      return [...byCourse].map(([moodleId, e]) => ({
        key: `review-${moodleId}`,
        to: `/demandes?course=${moodleId}`,
        title: t('registration.notifications.toReview', { count: e.count }),
        detail: e.name,
      }));
    }
    if (!isStudent) return [];
    const since = Date.now() - 14 * 24 * 3600 * 1000;
    return (mine.data ?? [])
      .filter((r) => (r.status === 'APPROVED' || r.status === 'REJECTED') && r.decidedAt && Date.parse(r.decidedAt) >= since)
      .map((r) => ({
        key: `req-${r.id}`,
        to: r.status === 'APPROVED' ? '/courses' : '/courses/catalogue',
        title: t(r.status === 'APPROVED' ? 'registration.notifications.approved' : 'registration.notifications.rejected'),
        detail: r.status === 'REJECTED' && r.reason ? `${r.courseName} · ${t('registration.catalogue.reason', { reason: r.reason })}` : r.courseName,
      }));
  }, [canReview, isStudent, review.data, mine.data, t]);
}

export function NotificationsButton() {
  const { t } = useTranslation();
  const { isTeacher } = useAuth();
  const notices = useRegistrationNotices();
  const assignments = useAssignments();
  const items = useMemo(() => {
    const list = assignments.data ?? [];
    if (isTeacher) return list.filter((a) => (a.counts?.toGrade ?? 0) > 0);
    return list.filter((a) => {
      if (!a.dueDate) return false;
      const d = daysUntil(a.dueDate);
      return d >= 0 && d <= 7 && isOpenStatus(assignmentStatus(a));
    });
  }, [assignments.data, isTeacher]);
  const count = items.length + notices.length;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={count ? t('shell.notifications.labelUnread', { count }) : t('shell.notifications.label')}
          className="relative inline-flex size-[2.875rem] shrink-0 items-center justify-center rounded-full bg-card text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:border dark:border-border"
        >
          <Icon icon={Notification01Icon} />
          {count > 0 && <span aria-hidden="true" className="absolute end-2.5 top-2.5 size-2 rounded-full bg-primary ring-2 ring-card" />}
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={t('shell.notifications.title')}>
        <h2 className="mb-2 text-subsection">{t('shell.notifications.title')}</h2>
        {count === 0 ? (
          <p className="text-body-sm text-muted-foreground">{t('shell.notifications.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {notices.map((n) => (
              <li key={n.key}>
                <Link to={n.to} className="flex min-h-11 flex-col justify-center rounded-md px-2 py-1.5 hover:bg-muted">
                  <span className="text-body-sm font-bold">{n.title}</span>
                  <span className="text-caption text-muted-foreground">{n.detail}</span>
                </Link>
              </li>
            ))}
            {items.map((a) => (
              <li key={a.id}>
                <Link to={`/assignments/${a.id}`} className="flex min-h-11 flex-col justify-center rounded-md px-2 py-1.5 hover:bg-muted">
                  <span className="text-body-sm font-bold">{a.name}</span>
                  <span className="text-caption text-muted-foreground">
                    {isTeacher
                      ? `${a.courseShortName ?? a.courseTitle} · ${t('shell.badge.toGrade', { label: t('shell.nav.toGrade'), count: a.counts?.toGrade ?? 0 })}`
                      : `${a.courseShortName ?? a.courseTitle} · ${formatLongDate(a.dueDate!)}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
