/**
 * Login page (spec §7, decisions 1–4): the form sits in a white card; the
 * transparent cut-out of the boy stands directly on the page background
 * beside it (no panel, no blend mode, no shadow). No server is ever shown (T2).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { LocalProfileDto } from '@mc/types';
import { ArrowLeft01Icon, LanguageSkillIcon, Moon02Icon, Sun03Icon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk, usePublicConfig } from '../../api/queries.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { getCapabilities } from '../../runtime.ts';
import { Logo } from '../../components/shell/Logo.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '../../components/ui/overlay.tsx';
import { resolvedTheme, setPreferences, usePreferences, type Language } from '../../lib/preferences.ts';
import { setLanguage } from '../../lib/language.ts';
import { LoginForm } from './LoginForm.tsx';
import { AnnouncementBanner } from '../../components/AnnouncementBanner.tsx';
import { ProfilePicker } from './ProfilePicker.tsx';
import { LoginIllustration } from './LoginIllustration.tsx';

export { setLanguage } from '../../lib/language.ts';

export function LanguageMenu({ className }: { className?: string }) {
  const { t } = useTranslation();
  const prefs = usePreferences();
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" className={className}>
          <Icon icon={LanguageSkillIcon} />
          <span className="sr-only">{t('auth.changeLanguage')} : </span>
          <span lang={prefs.language}>{prefs.language === 'fr' ? 'Français' : 'English'}</span>
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuRadioGroup value={prefs.language} onValueChange={(v) => setLanguage(v as Language)}>
          <MenuRadioItem value="fr" lang="fr">
            Français
          </MenuRadioItem>
          <MenuRadioItem value="en" lang="en">
            English
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

export function ThemeToggle() {
  const { t } = useTranslation();
  const prefs = usePreferences();
  const dark = resolvedTheme(prefs) === 'dark';
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={t('auth.changeTheme')}
      title={dark ? t('auth.themeToLight') : t('auth.themeToDark')}
      onClick={() => setPreferences({ theme: dark ? 'light' : 'dark' })}
    >
      <Icon icon={dark ? Sun03Icon : Moon02Icon} />
    </Button>
  );
}

type View = { kind: 'picker' } | { kind: 'login'; profile: LocalProfileDto | null } | { kind: 'add' };

export function LoginPage() {
  const { t } = useTranslation();
  const { expired } = useAuth();
  const caps = getCapabilities();
  const desktop = caps.localProfiles;
  const profiles = useQuery({ queryKey: qk.profiles, queryFn: endpoints.profiles, enabled: desktop, retry: false });
  const list = useMemo(() => profiles.data ?? [], [profiles.data]);
  const [view, setView] = useState<View | null>(desktop ? null : { kind: 'login', profile: null });

  // Desktop: show the picker when ≥ 1 profile exists, else the add-account form.
  useEffect(() => {
    if (!desktop || view) return;
    if (profiles.isSuccess) setView(list.length > 0 ? { kind: 'picker' } : { kind: 'add' });
    else if (profiles.isError) setView({ kind: 'add' });
  }, [desktop, view, profiles.isSuccess, profiles.isError, list.length]);
  // Removing the last profile falls back to the add form.
  useEffect(() => {
    if (view?.kind === 'picker' && profiles.isSuccess && list.length === 0) setView({ kind: 'add' });
  }, [view, profiles.isSuccess, list.length]);

  useEffect(() => {
    document.title = `${t('auth.login.submit')} · ${t('common.appName')}`;
  }, [t]);

  const showProfiles = desktop && list.length > 0 ? () => setView({ kind: 'picker' }) : undefined;
  // ADR-013: "Créer un compte" when the Superadmin left a sign-up form open.
  const registration = usePublicConfig().data?.registration;
  const canRegister = !!(registration?.students || registration?.teachers) && (view?.kind === 'add' || (view?.kind === 'login' && !view.profile));
  const notice = expired ? t('errors.code.UNAUTHENTICATED') : null;

  let heading = t('auth.login.title');
  let sub = t('auth.login.subtitle');
  let body: React.ReactNode = (
    <div className="flex justify-center py-10" role="status">
      <Spinner />
      <span className="sr-only">{t('common.loading')}</span>
    </div>
  );
  if (view?.kind === 'picker') {
    heading = t('auth.profiles.title');
    sub = t('auth.profiles.subtitle');
    body = <ProfilePicker profiles={list} onSelect={(p) => setView({ kind: 'login', profile: p })} onAddAccount={() => setView({ kind: 'add' })} />;
  } else if (view?.kind === 'add') {
    heading = list.length ? t('auth.profiles.addTitle') : t('auth.login.title');
    sub = list.length ? t('auth.profiles.addSubtitle') : t('auth.login.subtitle');
    body = <LoginForm mode="add" hasLocalProfiles={list.length > 0} onShowProfiles={showProfiles} notice={notice} />;
  } else if (view?.kind === 'login') {
    body = view.profile ? (
      <LoginForm key={view.profile.id} mode="profile" profile={view.profile} hasLocalProfiles onShowProfiles={showProfiles} notice={notice} />
    ) : (
      <LoginForm mode="web" notice={notice} />
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-[67.5rem] flex-col gap-4 px-4 py-4 md:px-6 md:py-6 lg:py-8">
        <div className="flex items-center justify-end gap-1">
          <LanguageMenu />
          <ThemeToggle />
        </div>
        <AnnouncementBanner />
        <main className="flex flex-1 flex-col items-center justify-center gap-6 lg:grid lg:grid-cols-[minmax(23.75rem,28.75rem)_1fr] lg:items-center lg:gap-12">
          <div className="hidden w-full md:block lg:order-2 lg:h-full lg:max-h-[40rem]">
            <LoginIllustration />
          </div>
          <div className="w-full max-w-[28.75rem] rounded-3xl bg-card p-6 text-card-foreground shadow-raised sm:rounded-4xl sm:px-12 sm:py-10 lg:order-1 dark:border dark:border-border dark:shadow-none">
            <div className="flex flex-col gap-7">
              <Logo />
              <div className="flex flex-col gap-2">
                <h1 className="text-[1.875rem] leading-tight font-extrabold tracking-[-0.02em] sm:text-display">{heading}</h1>
                <p className="text-body text-muted-foreground">{sub}</p>
              </div>
              {view?.kind === 'add' && list.length > 0 && (
                <Button variant="link" onClick={() => setView({ kind: 'picker' })} className="-mt-3 self-start">
                  <Icon icon={ArrowLeft01Icon} size={18} />
                  {t('auth.profiles.backToProfiles')}
                </Button>
              )}
              {body}
              {canRegister && (
                <p className="-mt-2 text-center text-body-sm text-muted-foreground">
                  {t('registration.loginLink.prompt')}{' '}
                  <Link to="/register" className="inline-flex min-h-11 items-center font-bold text-primary hover:underline">
                    {t('registration.loginLink.action')}
                  </Link>
                </p>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
