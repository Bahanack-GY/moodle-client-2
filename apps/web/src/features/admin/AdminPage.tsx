/**
 * Administration console (S8, web only). ADMIN reads; SUPERADMIN acts.
 * STUDENT/TEACHER get a 403 page; the desktop app points to the web version.
 */
import { Link, NavLink, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  Book02Icon,
  ComputerIcon,
  ComputerPhoneSyncIcon,
  DashboardSquare01Icon,
  Note01Icon,
  Settings02Icon,
  ShieldBanIcon,
  UserMultipleIcon,
  UserCheck01Icon,
} from '@hugeicons/core-free-icons';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { buttonVariants } from '../../components/ui/button.tsx';
import { CountBadge, Panel } from '../../components/ui/misc.tsx';
import { EmptyState } from '../../components/ui/states.tsx';
import { getRuntime } from '../../runtime.ts';
import { cn } from '../../lib/utils.ts';
import { useAdminRole } from './shared.tsx';
import { OverviewSection } from './OverviewSection.tsx';
import { UsersSection } from './UsersSection.tsx';
import { CoursesSection } from './CoursesSection.tsx';
import { DevicesSection } from './DevicesSection.tsx';
import { AuditSection } from './AuditSection.tsx';
import { ConfigSection } from './ConfigSection.tsx';
import { TeacherApplicationsSection, usePendingApplications } from './TeacherApplicationsSection.tsx';

const SECTIONS = ['overview', 'users', 'courses', 'teacher-applications', 'devices', 'audit', 'config'] as const;
type Section = (typeof SECTIONS)[number];
/** KYC data (ADR-013): only SUPERADMIN sees this section. */
const SUPER_ONLY: readonly Section[] = ['teacher-applications'];
const navLabelKey = (s: Section) => (s === 'teacher-applications' ? 'admin.nav.teacherApplications' : (`admin.nav.${s}` as const));

const ICONS: Record<Section, IconSvg> = {
  overview: DashboardSquare01Icon,
  users: UserMultipleIcon,
  courses: Book02Icon,
  'teacher-applications': UserCheck01Icon,
  devices: ComputerPhoneSyncIcon,
  audit: Note01Icon,
  config: Settings02Icon,
};

const VIEWS: Record<Section, () => React.JSX.Element> = {
  overview: OverviewSection,
  users: UsersSection,
  courses: CoursesSection,
  'teacher-applications': TeacherApplicationsSection,
  devices: DevicesSection,
  audit: AuditSection,
  config: ConfigSection,
};

function SectionNav({ current }: { current: Section }) {
  const { t } = useTranslation();
  const { isSuper } = useAdminRole();
  const pending = usePendingApplications(isSuper).data?.length ?? 0;
  return (
    <nav aria-label={t('admin.nav.label')} className="-mx-1 overflow-x-auto px-1 pb-1">
      <ul className="flex min-w-max gap-1 rounded-full bg-card p-1 dark:border dark:border-border">
        {SECTIONS.filter((s) => isSuper || !SUPER_ONLY.includes(s)).map((s) => (
          <li key={s}>
            <NavLink
              to={s === 'overview' ? '/admin' : `/admin/${s}`}
              end
              aria-current={s === current ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-body-sm font-semibold whitespace-nowrap transition-colors',
                s === current ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Icon icon={ICONS[s]} size={18} />
              {t(navLabelKey(s))}
              {s === 'teacher-applications' && pending > 0 && (
                <>
                  <CountBadge count={pending} inverted={s === current} />
                  <span className="sr-only">, {t('registration.applications.badge', { count: pending })}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Forbidden() {
  const { t } = useTranslation();
  return (
    <Panel>
      <EmptyState
        icon={ShieldBanIcon}
        title={<span role="heading" aria-level={2}>{t('admin.forbidden.title')}</span>}
        body={t('admin.forbidden.body')}
        action={
          <Link to="/" className={buttonVariants({ variant: 'primary' })}>
            {t('admin.forbidden.back')}
          </Link>
        }
      />
    </Panel>
  );
}

export function AdminPage() {
  const { t } = useTranslation();
  const { section } = useParams();
  const { isAdmin, isSuper } = useAdminRole();
  const desktop = getRuntime().client === 'desktop';
  const current: Section = (SECTIONS as readonly string[]).includes(section ?? '') ? (section as Section) : 'overview';
  usePageTitle(
    desktop || isAdmin ? (current === 'overview' ? t('admin.title') : `${t('admin.title')} · ${t(navLabelKey(current))}`) : t('admin.title'),
    desktop || !isAdmin ? undefined : t('admin.subtitle'),
  );

  if (desktop) {
    return (
      <Panel>
        <EmptyState
          icon={ComputerIcon}
          title={<span role="heading" aria-level={2}>{t('admin.desktopOnly.title')}</span>}
          body={t('admin.desktopOnly.body')}
        />
      </Panel>
    );
  }
  if (!isAdmin || (SUPER_ONLY.includes(current) && !isSuper)) return <Forbidden />;

  const View = VIEWS[current];
  return (
    <>
      <SectionNav current={current} />
      <View />
    </>
  );
}
