/**
 * Profile (spec §5.10 "Profil"): read-only from Moodle. Shows the account,
 * never the server URL. "Ouvrir mon profil Moodle" opens in a new tab and is
 * disabled offline.
 */
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight01Icon, ArrowUpRight01Icon, ComputerIcon, Settings02Icon } from '@hugeicons/core-free-icons';
import { useUser } from '../../auth/AuthProvider.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { SyncCard } from '../../sync/SyncIndicator.tsx';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { buttonVariants } from '../../components/ui/button.tsx';
import { Avatar, Panel, PanelHeader } from '../../components/ui/misc.tsx';
import { Tooltip } from '../../components/ui/overlay.tsx';
import { moodleUrl } from '../../lib/moodle-url.ts';
import { getRuntime } from '../../runtime.ts';
import { cn } from '../../lib/utils.ts';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border py-3 last:border-0 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="text-caption font-semibold text-muted-foreground sm:w-44 sm:shrink-0">{label}</dt>
      <dd className="min-w-0 text-body break-words">{children}</dd>
    </div>
  );
}

export function ProfilePage() {
  const { t } = useTranslation();
  const user = useUser();
  const { online } = useSync();
  usePageTitle(t('profile.title'), t('profile.subtitle'));
  const href = moodleUrl('/user/profile.php');
  const client = getRuntime().client;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Panel aria-labelledby="profile-identity">
        <div className="mb-5 flex flex-wrap items-center gap-4">
          <Avatar name={user.name} size={80} tint="orange" />
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id="profile-identity" className="text-hero break-words">
              {user.name}
            </h2>
            <p className="text-body-sm text-muted-foreground">{t(`common.role.${user.role}`)}</p>
          </div>
        </div>
        <dl className="flex flex-col">
          <Row label={t('profile.fullName')}>{user.name}</Row>
          <Row label={t('profile.role')}>{t(`common.role.${user.role}`)}</Row>
          <Row label={t('profile.username')}>
            <span className="tabular-nums">{user.username}</span>
          </Row>
        </dl>
        <p className="mt-3 text-caption text-muted-foreground">{t('profile.readOnly')}</p>
        {href &&
          (online ? (
            <a href={href} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: 'outline' }), 'mt-4')}>
              {t('profile.openMoodle')}
              <Icon icon={ArrowUpRight01Icon} size={16} />
              <span className="sr-only">{t('profile.newTab')}</span>
            </a>
          ) : (
            <Tooltip content={t('common.requiresInternet')}>
              <span
                role="link"
                aria-disabled="true"
                tabIndex={0}
                aria-describedby="profile-moodle-offline"
                className={cn(buttonVariants({ variant: 'outline' }), 'mt-4 cursor-not-allowed opacity-50')}
              >
                {t('profile.openMoodle')}
                <Icon icon={ArrowUpRight01Icon} size={16} />
                <span id="profile-moodle-offline" className="sr-only">
                  {t('common.requiresInternet')}
                </span>
              </span>
            </Tooltip>
          ))}
      </Panel>

      <div className="flex flex-col gap-5">
        <Panel aria-labelledby="profile-device">
          <PanelHeader id="profile-device" title={t('profile.device')} />
          <p className="mb-4 flex items-center gap-2 text-body-sm">
            <Icon icon={ComputerIcon} className="text-muted-foreground" />
            <span>
              <span className="font-semibold">{t('profile.client')}</span>
              {'\u00a0: '}
              {client === 'desktop' ? t('profile.deviceDesktop') : t('profile.deviceWeb')}
            </span>
          </p>
          <SyncCard />
        </Panel>
        <Panel>
          <Link to="/settings" className="-m-2 flex min-h-11 items-center gap-3 rounded-xl p-2 hover:bg-muted">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground">
              <Icon icon={Settings02Icon} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body font-bold">{t('profile.settingsLink')}</span>
              <span className="text-caption text-muted-foreground">{t('profile.settingsHint')}</span>
            </span>
            <Icon icon={ArrowRight01Icon} className="shrink-0 text-muted-foreground" />
          </Link>
        </Panel>
      </div>
    </div>
  );
}
