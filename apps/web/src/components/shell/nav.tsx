import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  AssignmentsIcon,
  Book02Icon,
  BubbleChatIcon,
  Calendar03Icon,
  ChartColumnIcon,
  DashboardSquare01Icon,
  Folder02Icon,
  Quiz01Icon,
  ShieldUserIcon,
  Settings02Icon,
  UserAdd01Icon,
} from '@hugeicons/core-free-icons';
import { Icon, type IconSvg } from '../ui/icon.tsx';
import { CountBadge } from '../ui/misc.tsx';
import { Tooltip } from '../ui/overlay.tsx';
import { UserRole } from '@mc/types';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { useAssignments, useConversations, useEnrolmentReview } from '../../api/queries.ts';
import { assignmentStatus, isOpenStatus } from '../../lib/domain.ts';
import { cn } from '../../lib/utils.ts';
import { prefetchPath } from '../../app/prefetch.ts';

interface NavItem {
  to: string;
  label: string;
  icon: IconSvg;
  count?: number;
  /** Full meaning incl. the badge ("Messages, 3 non lus"): used by the icon rail. */
  ariaLabel?: string;
  /** Screen-reader text after the visible badge ("non lus"). */
  badgeSuffix?: string;
  end?: boolean;
}

export function useNavItems(): { main: NavItem[]; settings: NavItem; admin: NavItem | null } {
  const { t } = useTranslation();
  const { isTeacher, user } = useAuth();
  const isAdmin = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERADMIN;
  const assignments = useAssignments();
  const conversations = useConversations();

  const dueCount = (assignments.data ?? []).filter((a) => {
    if (isTeacher) return false;
    const s = assignmentStatus(a);
    return isOpenStatus(s) && s !== 'overdue';
  }).length;
  const toGrade = isTeacher ? (assignments.data ?? []).reduce((n, a) => n + (a.counts?.toGrade ?? 0), 0) : 0;
  const unread = (conversations.data ?? []).reduce((n, c) => n + (c.unreadCount ?? 0), 0);
  // ADR-013/014: enrolment requests waiting for a decision (teachers: their courses; admins: all).
  const canReview = isTeacher || isAdmin;
  const review = useEnrolmentReview(null, canReview);
  const toReview = canReview ? (review.data?.length ?? 0) : 0;
  const rLabel = t('shell.nav.requests');

  const aLabel = isTeacher ? t('shell.nav.toGrade') : t('shell.nav.assignments');
  const aCount = isTeacher ? toGrade : dueCount;
  const mLabel = t('shell.nav.messages');

  // Administrators aren't enrolled in courses: course, assignment, quiz, grade,
  // calendar and media pages would only ever be empty for them. They keep
  // Accueil (admin home), Messages, Administration and Paramètres.
  // They also decide enrolment requests (Demandes).
  const forAdmin = (items: NavItem[]) => (isAdmin ? items.filter((i) => i.to === '/' || i.to === '/demandes' || i.to === '/messages') : items);

  return {
    main: forAdmin([
      { to: '/', label: t('shell.nav.dashboard'), icon: DashboardSquare01Icon, end: true },
      { to: '/courses', label: t('shell.nav.courses'), icon: Book02Icon },
      ...(canReview
        ? [
            {
              to: '/demandes',
              label: rLabel,
              icon: UserAdd01Icon,
              count: toReview,
              ariaLabel: toReview ? `${rLabel}, ${t('registration.notifications.toReview', { count: toReview })}` : undefined,
              badgeSuffix: t('registration.review.badgeSuffix', { count: toReview }),
            },
          ]
        : []),
      {
        to: '/assignments',
        label: aLabel,
        icon: AssignmentsIcon,
        count: aCount,
        ariaLabel: aCount
          ? isTeacher
            ? t('shell.badge.toGrade', { label: aLabel, count: aCount })
            : t('shell.badge.assignments', { label: aLabel, count: aCount })
          : undefined,
        badgeSuffix: isTeacher ? t('shell.badgeSuffix.toGrade', { count: aCount }) : t('shell.badgeSuffix.assignments', { count: aCount }),
      },
      { to: '/quizzes', label: t('shell.nav.quizzes'), icon: Quiz01Icon },
      { to: '/grades', label: t('shell.nav.grades'), icon: ChartColumnIcon },
      { to: '/calendar', label: t('shell.nav.calendar'), icon: Calendar03Icon },
      { to: '/media', label: t('shell.nav.media'), icon: Folder02Icon },
      {
        to: '/messages',
        label: mLabel,
        icon: BubbleChatIcon,
        count: unread,
        ariaLabel: unread ? t('shell.badge.messages', { label: mLabel, count: unread }) : undefined,
        badgeSuffix: t('shell.badgeSuffix.messages', { count: unread }),
      },
    ]),
    settings: { to: '/settings', label: t('shell.nav.settings'), icon: Settings02Icon },
    // Administration (S8): only ADMIN / SUPERADMIN see it.
    admin: isAdmin ? { to: '/admin', label: t('shell.nav.admin'), icon: ShieldUserIcon } : null,
  };
}

export function NavItemLink({ item, compact, onNavigate }: { item: NavItem; compact?: boolean; onNavigate?: () => void }) {
  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      onMouseEnter={() => prefetchPath(item.to)}
      onFocus={() => prefetchPath(item.to)}
      // Icon rail: no visible text, so an aria-label. Full sidebar: the name
      // comes from the visible label + badge + sr-only meaning (WCAG 2.5.3).
      aria-label={compact ? (item.ariaLabel ?? item.label) : undefined}
      className={({ isActive }) =>
        cn(
          'group relative flex min-h-11 items-center gap-3 rounded-md text-body font-semibold transition-colors',
          compact ? 'justify-center px-0' : 'px-3.5',
          isActive ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon icon={item.icon} className="shrink-0" />
          {!compact && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
          {!!item.count && (
            <>
              {!compact && <span className="sr-only">, </span>}
              <CountBadge count={item.count} inverted={isActive} visible={!compact} className={compact ? 'absolute -end-0.5 -top-0.5 min-w-5 px-1.5' : ''} />
              {!compact && item.badgeSuffix && <span className="sr-only"> {item.badgeSuffix}</span>}
            </>
          )}
        </>
      )}
    </NavLink>
  );
  return compact ? (
    <Tooltip content={item.label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}
