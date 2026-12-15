/**
 * Admin / Superadmin home: the jobs they come for, one click each
 * (round 3 UX: an admin used to land on an empty student dashboard).
 */
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { UserRole } from '@mc/types';
import {
  ArrowRight01Icon,
  BookOpen01Icon,
  ComputerPhoneSyncIcon,
  UserCheck01Icon,
  UserMultiple02Icon,
  Key01Icon,
  Megaphone01Icon,
  Note01Icon,
  Search01Icon,
  UserAdd01Icon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { useUser } from '../../auth/AuthProvider.tsx';
import { getRuntime } from '../../runtime.ts';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { Chip, Panel, PanelHeader } from '../../components/ui/misc.tsx';
import { prefetchPath } from '../../app/prefetch.ts';

function Action({ to, icon, title, body, badge }: { to: string; icon: IconSvg; title: string; body: string; badge?: number }) {
  return (
    <li>
      <Link
        to={to}
        onMouseEnter={() => prefetchPath(to)}
        onFocus={() => prefetchPath(to)}
        className="grid h-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl bg-muted p-3 hover:bg-primary-subtle"
      >
        <span aria-hidden="true" className="flex size-11 items-center justify-center rounded-lg bg-card text-primary">
          <Icon icon={icon} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-body-sm font-bold">{title}</span>
          <span className="text-caption text-muted-foreground">{body}</span>
        </span>
        <span className="flex items-center gap-2">
          {!!badge && (
            <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-micro font-bold text-primary-foreground tabular-nums">
              {badge}
            </span>
          )}
          <Icon icon={ArrowRight01Icon} className="text-muted-foreground" />
        </span>
      </Link>
    </li>
  );
}

export function AdminHome() {
  const { t } = useTranslation();
  const user = useUser();
  const desktop = getRuntime().client === 'desktop';
  const overview = useQuery({ queryKey: qk.admin('overview'), queryFn: endpoints.admin.overview, enabled: !desktop });
  const isSuper = user.role === UserRole.SUPERADMIN;
  const total = overview.data ? Object.values(overview.data.usersByRole).reduce((a, b) => a + b, 0) : null;

  return (
    <Panel aria-labelledby="dash-admin">
      <PanelHeader
        id="dash-admin"
        title={t('dashboard.admin.title')}
        action={
          overview.data && (
            <Chip tone={overview.data.serverTokenSet ? 'success' : 'warning'} icon={Key01Icon}>
              {overview.data.serverTokenSet ? t('dashboard.admin.tokenOk') : t('dashboard.admin.tokenMissing')}
            </Chip>
          )
        }
      />
      {desktop ? (
        <p className="text-body-sm text-muted-foreground">{t('dashboard.admin.webOnly')}</p>
      ) : (
        <>
          {overview.data && (
            <p className="mb-3 text-body-sm text-muted-foreground">
              {t('dashboard.admin.summary', { users: total ?? 0, devices: overview.data.devices, syncs: overview.data.syncsLast24h })}
            </p>
          )}
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {isSuper && (
              <Action
                to="/admin/teacher-applications"
                icon={UserCheck01Icon}
                title={t('dashboard.admin.applications')}
                body={t('dashboard.admin.applicationsBody')}
                badge={overview.data?.pendingTeacherApplications ?? 0}
              />
            )}
            <Action to="/demandes" icon={UserMultiple02Icon} title={t('dashboard.admin.enrolments')} body={t('dashboard.admin.enrolmentsBody')} />
            {isSuper && (
              <Action to="/admin/courses?create=1" icon={BookOpen01Icon} title={t('dashboard.admin.createCourse')} body={t('dashboard.admin.createCourseBody')} />
            )}
            <Action to="/admin/users" icon={Search01Icon} title={t('dashboard.admin.findUser')} body={t('dashboard.admin.findUserBody')} />
            {isSuper && (
              <Action to="/admin/users?create=1" icon={UserAdd01Icon} title={t('dashboard.admin.createTeacher')} body={t('dashboard.admin.createTeacherBody')} />
            )}
            <Action to="/admin/devices" icon={ComputerPhoneSyncIcon} title={t('dashboard.admin.devices')} body={t('dashboard.admin.devicesBody')} />
            <Action to="/admin/audit" icon={Note01Icon} title={t('dashboard.admin.audit')} body={t('dashboard.admin.auditBody')} />
            <Action to="/admin/config" icon={Megaphone01Icon} title={t('dashboard.admin.config')} body={t('dashboard.admin.configBody')} />
          </ul>
        </>
      )}
    </Panel>
  );
}
