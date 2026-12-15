/**
 * Settings (spec §5.10): one page, left sub-nav of anchors on desktop, stacked
 * panels on phone. Every setting applies instantly and persists locally, so the
 * page works fully offline.
 */
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { RadioGroup } from 'radix-ui';
import {
  ComputerIcon,
  Delete02Icon,
  HardDriveIcon,
  LanguageSkillIcon,
  Logout03Icon,
  Moon02Icon,
  RefreshIcon,
  Sun03Icon,
  UserSwitchIcon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { useFiles } from '../../api/queries.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SelectField } from '../../components/ui/field.tsx';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { Avatar, Meter, Panel, PanelHeader, Skeleton, Switch } from '../../components/ui/misc.tsx';
import { ConfirmDialog, Tooltip } from '../../components/ui/overlay.tsx';
import { ErrorPanel } from '../../components/ui/states.tsx';
import { setPreferences, usePreferences, type Language, type Preferences, type ThemePref } from '../../lib/preferences.ts';
import { useDownloads } from '../../lib/downloads.tsx';
import { formatBytes, formatShortDate, formatTime, isSameDay } from '../../lib/format.ts';
import { getCapabilities } from '../../runtime.ts';
import { cn } from '../../lib/utils.ts';
import { setLanguage } from '../../lib/language.ts';

const SECTIONS = ['appearance', 'language', 'sync', 'storage', 'account', 'accessibility'] as const;
type Section = (typeof SECTIONS)[number];

function SettingsSection({ id, title, children }: { id: Section; title: string; children: ReactNode }) {
  return (
    <Panel aria-labelledby={`settings-${id}-title`} id={`settings-${id}`} className="scroll-mt-5">
      <PanelHeader id={`settings-${id}-title`} title={title} />
      <div className="flex flex-col gap-4">{children}</div>
    </Panel>
  );
}

function ThemeCards() {
  const { t } = useTranslation();
  const prefs = usePreferences();
  const options: { value: ThemePref; label: string; icon: IconSvg }[] = [
    { value: 'light', label: t('settings.appearance.light'), icon: Sun03Icon },
    { value: 'dark', label: t('settings.appearance.dark'), icon: Moon02Icon },
    { value: 'system', label: t('settings.appearance.system'), icon: ComputerIcon },
  ];
  return (
    <div className="flex flex-col gap-2">
      <span id="theme-label" className="text-caption font-semibold">
        {t('settings.appearance.theme')}
      </span>
      <RadioGroup.Root
        aria-labelledby="theme-label"
        aria-describedby="theme-hint"
        value={prefs.theme}
        onValueChange={(v) => setPreferences({ theme: v as ThemePref })}
        className="grid grid-cols-1 gap-2 sm:grid-cols-3"
      >
        {options.map((o) => (
          <RadioGroup.Item
            key={o.value}
            value={o.value}
            className="group flex min-h-11 items-center gap-2.5 rounded-xl border border-border-strong bg-card px-4 py-2.5 text-start text-body-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[state=checked]:border-2 data-[state=checked]:border-primary data-[state=checked]:bg-primary-subtle data-[state=checked]:text-primary-subtle-foreground"
          >
            <Icon icon={o.icon} />
            <span className="flex-1">{o.label}</span>
            <span
              aria-hidden="true"
              className="flex size-5 items-center justify-center rounded-full border-2 border-border-strong group-data-[state=checked]:border-primary"
            >
              <RadioGroup.Indicator className="size-2.5 rounded-full bg-primary" />
            </span>
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
      <p id="theme-hint" className="text-caption text-muted-foreground">
        {t('settings.appearance.systemHint')}
      </p>
    </div>
  );
}

function lastSyncText(t: TFunction, iso: string | null): string {
  if (!iso) return t('settings.sync.never');
  const d = new Date(iso);
  return isSameDay(d, new Date())
    ? t('settings.sync.lastToday', { time: formatTime(d) })
    : t('settings.sync.lastOn', { date: formatShortDate(d), time: formatTime(d) });
}

function StorageSection() {
  const { t } = useTranslation();
  const files = useFiles();
  const downloads = useDownloads();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const downloaded = useMemo(() => (files.data ?? []).filter((f) => f.downloaded), [files.data]);
  const used = downloaded.reduce((n, f) => n + (f.fileSize ?? 0), 0);
  const total = (files.data ?? []).reduce((n, f) => n + (f.fileSize ?? 0), 0);

  async function clear() {
    setBusy(true);
    try {
      for (const f of downloaded) await downloads.remove(f.id);
      toast.success(t('settings.storage.cleared'));
      setConfirm(false);
    } catch {
      toast.error(t('errors.code.UNKNOWN'));
    } finally {
      setBusy(false);
    }
  }

  if (files.isPending) return <Skeleton className="h-20" />;
  if (files.isError) return <ErrorPanel error={files.error} onRetry={() => void files.refetch()} />;
  const usedText = t('settings.storage.used', { size: formatBytes(used) });
  return (
    <>
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-body-sm font-semibold">
          <Icon icon={HardDriveIcon} className="text-muted-foreground" />
          {usedText}
        </p>
        <Meter value={used} max={Math.max(total, used, 1)} label={t('settings.storage.meterLabel')} valueText={usedText} />
        <p className="text-caption text-muted-foreground">
          {downloaded.length ? t('settings.storage.files', { count: downloaded.length }) : t('settings.storage.empty')}
        </p>
      </div>
      <Button variant="outline-destructive" className="self-start" disabled={downloaded.length === 0} onClick={() => setConfirm(true)}>
        <Icon icon={Delete02Icon} size={18} />
        {t('settings.storage.clear')}
      </Button>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('settings.storage.clearTitle')}
        description={t('settings.storage.clearBody')}
        confirmLabel={t('settings.storage.clearConfirm')}
        destructive
        busy={busy}
        onConfirm={() => void clear()}
      >
        <p className="rounded-lg bg-info-subtle p-3 text-body-sm font-semibold text-info-subtle-foreground">{t('settings.storage.clearKept')}</p>
      </ConfirmDialog>
    </>
  );
}

function AccountSection() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { signOut, profileId, user } = useAuth();
  const { state } = useSync();
  const caps = getCapabilities();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);

  const logout = () => {
    signOut();
    navigate('/login', { replace: true });
  };

  async function removeProfile() {
    if (!profileId) return;
    setBusy(true);
    try {
      await endpoints.deleteProfile(profileId);
      toast.success(t('settings.account.removed'));
      logout();
    } catch {
      toast.error(t('errors.code.UNKNOWN'));
      setBusy(false);
    }
  }

  return (
    <>
      {user && (
        <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-muted p-4">
          <Avatar name={user.name} size={56} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="text-body font-bold">{user.name}</p>
            <dl aria-label={t('settings.account.profileLabel')} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-body-sm">
              <dt className="text-muted-foreground">{t('settings.account.username')}</dt>
              <dd className="font-semibold break-all">{user.username}</dd>
              <dt className="text-muted-foreground">{t('settings.account.role')}</dt>
              <dd className="font-semibold">{t(`common.role.${user.role}`)}</dd>
            </dl>
          </div>
        </div>
      )}
      <p className="text-caption text-muted-foreground">{t('settings.account.changePasswordHint')}</p>
      <div className="flex flex-wrap gap-2">
        {caps.localProfiles && (
          <Button variant="outline" onClick={logout}>
            <Icon icon={UserSwitchIcon} size={18} />
            {t('settings.account.switchProfile')}
          </Button>
        )}
        <Button variant="outline" onClick={() => (state.pendingCount > 0 ? setConfirmLogout(true) : logout())}>
          <Icon icon={Logout03Icon} size={18} />
          {t('settings.account.logout')}
        </Button>
      </div>
      {caps.localProfiles && profileId && (
        <Button variant="outline-destructive" className="self-start" onClick={() => setConfirmRemove(true)}>
          <Icon icon={Delete02Icon} size={18} />
          {t('settings.account.removeProfile')}
        </Button>
      )}
      <ConfirmDialog
        open={confirmLogout}
        onOpenChange={setConfirmLogout}
        title={t('shell.account.logoutConfirmTitle')}
        description={t('shell.account.logoutPending', { count: state.pendingCount })}
        confirmLabel={t('settings.account.logout')}
        onConfirm={logout}
      />
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t('settings.account.removeTitle')}
        description={t('settings.account.removeBody')}
        confirmLabel={t('settings.account.removeConfirm')}
        destructive
        busy={busy}
        onConfirm={() => void removeProfile()}
      />
    </>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  usePageTitle(t('settings.title'), getCapabilities().deviceStorage ? t('settings.subtitle') : t('settings.subtitleWeb'));
  const prefs = usePreferences();
  const { state, syncNow, syncDisabledReason } = useSync();
  const caps = getCapabilities();
  const ids = { auto: useId(), wifi: useId(), motion: useId() };
  const set = (p: Partial<Preferences>) => setPreferences(p);

  const titles: Record<Section, string> = {
    appearance: t('settings.appearance.title'),
    language: t('settings.language.title'),
    sync: t('settings.sync.title'),
    storage: t('settings.storage.title'),
    account: t('settings.account.title'),
    accessibility: t('settings.accessibility.title'),
  };

  const jump = (s: Section) => {
    const el = document.getElementById(`settings-${s}`);
    el?.scrollIntoView({ behavior: prefs.reduceMotion ? 'auto' : 'smooth', block: 'start' });
    const h = document.getElementById(`settings-${s}-title`);
    if (h) {
      h.setAttribute('tabindex', '-1');
      h.focus({ preventScroll: true });
    }
  };

  const syncBtn = (
    <Button
      variant="secondary"
      className="self-start"
      onClick={syncDisabledReason ? undefined : syncNow}
      aria-disabled={syncDisabledReason ? true : undefined}
      aria-describedby={syncDisabledReason ? 'settings-sync-disabled' : undefined}
    >
      <Icon icon={RefreshIcon} size={18} />
      {t('settings.sync.now')}
    </Button>
  );

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <nav aria-label={t('settings.sectionsLabel')} className="hidden lg:block">
        <ul className="sticky top-5 flex flex-col gap-1 rounded-3xl bg-card p-3 dark:border dark:border-border">
          {SECTIONS.filter((s) => s !== 'storage' || caps.deviceStorage).map((s) => (
            <li key={s}>
              <a
                href={`#settings-${s}`}
                onClick={(e) => {
                  e.preventDefault();
                  jump(s);
                }}
                className="flex min-h-11 items-center rounded-md px-3 text-body-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {titles[s]}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex min-w-0 flex-col gap-5">
        <SettingsSection id="appearance" title={titles.appearance}>
          <ThemeCards />
        </SettingsSection>

        <SettingsSection id="language" title={titles.language}>
          <SelectField
            label={t('settings.language.label')}
            leading={<Icon icon={LanguageSkillIcon} size={18} />}
            value={prefs.language}
            onChange={(e) => setLanguage(e.target.value as Language)}
            containerClassName="max-w-xs"
          >
            <option value="fr" lang="fr">
              Français
            </option>
            <option value="en" lang="en">
              English
            </option>
          </SelectField>
        </SettingsSection>

        <SettingsSection id="sync" title={titles.sync}>
          <Switch
            id={ids.auto}
            label={t('settings.sync.auto')}
            description={t('settings.sync.autoHint')}
            checked={prefs.autoSync}
            onCheckedChange={(v) => set({ autoSync: v })}
          />
          <SelectField
            label={t('settings.sync.frequency')}
            value={String(prefs.syncFrequency)}
            disabled={!prefs.autoSync}
            onChange={(e) => set({ syncFrequency: Number(e.target.value) as Preferences['syncFrequency'] })}
            containerClassName="max-w-xs"
          >
            {[5, 15, 30].map((n) => (
              <option key={n} value={n}>
                {t('settings.sync.every', { count: n })}
              </option>
            ))}
          </SelectField>
          {caps.deviceStorage && (
            <Switch
              id={ids.wifi}
              label={t('settings.sync.wifiOnly')}
              description={t('settings.sync.wifiOnlyHint')}
              checked={prefs.wifiOnly}
              onCheckedChange={(v) => set({ wifiOnly: v })}
            />
          )}
          <p className="text-body-sm">
            <span className="font-semibold">{t('settings.sync.last')}</span>
            {' : '}
            <span className={cn('tabular-nums')}>{lastSyncText(t, state.lastSyncedAt)}</span>
          </p>
          {syncDisabledReason ? <Tooltip content={syncDisabledReason}>{syncBtn}</Tooltip> : syncBtn}
          {syncDisabledReason && (
            <span id="settings-sync-disabled" className="sr-only">
              {syncDisabledReason}
            </span>
          )}
        </SettingsSection>

        {/* A browser keeps no course files: nothing to manage there. */}
        {caps.deviceStorage && (
          <SettingsSection id="storage" title={titles.storage}>
            <StorageSection />
          </SettingsSection>
        )}

        <SettingsSection id="account" title={titles.account}>
          <AccountSection />
        </SettingsSection>

        <SettingsSection id="accessibility" title={titles.accessibility}>
          <Switch
            id={ids.motion}
            label={t('settings.accessibility.reduceMotion')}
            description={t('settings.accessibility.reduceMotionHint')}
            checked={prefs.reduceMotion}
            onCheckedChange={(v) => set({ reduceMotion: v })}
          />
        </SettingsSection>
      </div>
    </div>
  );
}
