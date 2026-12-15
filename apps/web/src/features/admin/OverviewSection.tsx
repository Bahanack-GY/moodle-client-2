import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { UserRole } from '@mc/types';
import {
  AlertCircleIcon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  ComputerPhoneSyncIcon,
  Key01Icon,
  RefreshIcon,
  ShieldUserIcon,
  UserCheck01Icon,
  UserIcon,
  UserMultipleIcon,
  Mortarboard02Icon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { buttonVariants } from '../../components/ui/button.tsx';
import { Chip, Panel, PanelHeader, Skeleton } from '../../components/ui/misc.tsx';
import { ErrorPanel } from '../../components/ui/states.tsx';
import { cn, TINT_CLASSES, type Tint } from '../../lib/utils.ts';
import { formatNumber } from '../../lib/format.ts';

const ROLE_TILES: { role: UserRole; icon: IconSvg; tint: Tint }[] = [
  { role: UserRole.STUDENT, icon: UserMultipleIcon, tint: 'blue' },
  { role: UserRole.TEACHER, icon: Mortarboard02Icon, tint: 'green' },
  { role: UserRole.ADMIN, icon: UserIcon, tint: 'orange' },
  { role: UserRole.SUPERADMIN, icon: ShieldUserIcon, tint: 'violet' },
];

function Tile({ value, label, icon, tint }: { value: string; label: string; icon: IconSvg; tint: Tint }) {
  const tc = TINT_CLASSES[tint];
  return (
    <div className={cn('flex min-h-[6.5rem] flex-col justify-between gap-2 rounded-2xl p-4', tc.bg)}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-stat tabular-nums">{value}</span>
        <Icon icon={icon} className={cn('shrink-0', tc.text)} />
      </div>
      <span className="text-caption font-semibold">{label}</span>
    </div>
  );
}

export function OverviewSection() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: qk.admin('overview'), queryFn: endpoints.admin.overview });

  if (q.isPending) {
    return (
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3" aria-busy="true">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-2xl" />
        ))}
      </div>
    );
  }
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;

  const o = q.data;
  const total = Object.values(o.usersByRole).reduce((a, b) => a + b, 0);
  return (
    <>
      <Panel aria-labelledby="admin-accounts">
        <PanelHeader
          id="admin-accounts"
          title={t('admin.overview.accounts')}
          action={
            <Link to="/admin/users" className="inline-flex min-h-11 items-center gap-1 text-body-sm font-semibold text-primary hover:underline">
              {t('admin.overview.seeUsers')}
              <Icon icon={ArrowRight01Icon} size={16} />
            </Link>
          }
        />
        <p className="-mt-2 mb-4 text-body-sm text-muted-foreground">{t('admin.overview.total', { count: total })}</p>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {ROLE_TILES.map((r) => (
            <Tile key={r.role} value={formatNumber(o.usersByRole[r.role] ?? 0)} label={t(`admin.roles.${r.role}`)} icon={r.icon} tint={r.tint} />
          ))}
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5">
        <Panel aria-labelledby="admin-activity">
          <PanelHeader
            id="admin-activity"
            title={t('admin.overview.statsLabel')}
            action={
              <Link to="/admin/devices" className="inline-flex min-h-11 items-center gap-1 text-body-sm font-semibold text-primary hover:underline">
                {t('admin.overview.seeDevices')}
                <Icon icon={ArrowRight01Icon} size={16} />
              </Link>
            }
          />
          <div className="grid grid-cols-2 gap-4">
            <Tile value={formatNumber(o.devices)} label={t('admin.overview.devices')} icon={ComputerPhoneSyncIcon} tint="teal" />
            <Tile value={formatNumber(o.syncsLast24h)} label={t('admin.overview.syncs')} icon={RefreshIcon} tint="pink" />
          </div>
        </Panel>

        <Panel aria-labelledby="admin-token">
          <PanelHeader id="admin-token" title={t('admin.overview.tokenTitle')} />
          <div className="flex flex-col items-start gap-3">
            {o.serverTokenSet ? (
              <Chip tone="success" icon={CheckmarkCircle02Icon}>
                {t('admin.overview.tokenSet')}
              </Chip>
            ) : (
              <Chip tone="warning" icon={AlertCircleIcon}>
                {t('admin.overview.tokenMissing')}
              </Chip>
            )}
            <p className="text-body-sm text-muted-foreground">
              {o.serverTokenSet ? t('admin.overview.tokenSetBody') : t('admin.overview.tokenMissingBody')}
            </p>
            <Link to="/admin/config" className={buttonVariants({ variant: o.serverTokenSet ? 'outline' : 'primary' })}>
              <Icon icon={Key01Icon} size={18} />
              {t('admin.overview.configure')}
            </Link>
          </div>
        </Panel>
      </div>

      {/* ADR-013: teacher applications waiting for a decision (SUPERADMIN only; null for ADMIN). */}
      {o.pendingTeacherApplications != null && (
        <Panel aria-labelledby="admin-applications">
          <PanelHeader
            id="admin-applications"
            title={t('registration.applications.overviewTitle')}
            action={
              <Link to="/admin/teacher-applications" className="inline-flex min-h-11 items-center gap-1 text-body-sm font-semibold text-primary hover:underline">
                {t('registration.applications.overviewLink')}
                <Icon icon={ArrowRight01Icon} size={16} />
              </Link>
            }
          />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Tile value={formatNumber(o.pendingTeacherApplications)} label={t('registration.applications.overviewTile')} icon={UserCheck01Icon} tint="orange" />
          </div>
        </Panel>
      )}
    </>
  );
}
