/**
 * App shell (spec §5.1):
 *  - lg+: floating 240px sidebar (logo, nav, settings, SyncCard) + header row
 *  - md: 76px icon rail (expandable with SidebarLeftIcon)
 *  - <md: sticky 56px top bar (menu, title, compact SyncPill, avatar) + left drawer
 * Skip link first, one <h1> per page (in the header), SyncPill always visible.
 */
import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Dialog as RDialog } from 'radix-ui';
import { LockKeyIcon, Menu01Icon, SidebarLeftIcon, Cancel01Icon } from '@hugeicons/core-free-icons';
import { Icon } from '../ui/icon.tsx';
import { Button } from '../ui/button.tsx';
import { SheetContent } from '../ui/overlay.tsx';
import { Logo, LogoMark } from './Logo.tsx';
import { NavItemLink, useNavItems } from './nav.tsx';
import { AccountMenu } from './AccountMenu.tsx';
import { NotificationsButton, SearchBox, SearchButton } from './TopBarTools.tsx';
import { PageTitleProvider, usePageTitleValue } from './page-title.tsx';
import { SyncCard, SyncPill } from '../../sync/SyncIndicator.tsx';
import { SyncLiveRegions, useSync } from '../../sync/SyncProvider.tsx';
import { cn } from '../../lib/utils.ts';
import { AnnouncementBanner } from '../AnnouncementBanner.tsx';
import { RealtimeChat } from '../../realtime/RealtimeChat.tsx';
import { CallProvider } from '../../features/calls/CallProvider.tsx';

function SkipLink() {
  const { t } = useTranslation();
  return (
    <a
      href="#main"
      onClick={(e) => {
        e.preventDefault();
        document.getElementById('main')?.focus();
      }}
      className="sr-only z-[100] rounded-full bg-primary px-5 py-3 font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:start-4 focus:top-4"
    >
      {t('common.skipToContent')}
    </a>
  );
}

function NavList({ compact, onNavigate }: { compact?: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { main, settings, admin } = useNavItems();
  return (
    <nav aria-label={t('shell.mainNav')} className="flex flex-1 flex-col gap-1">
      <ul className="flex flex-col gap-1">
        {/* Admins: their main job comes right after the dashboard. */}
        {(admin ? [main[0]!, admin, ...main.slice(1)] : main).map((item) => (
          <li key={item.to}>
            <NavItemLink item={item} compact={compact} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
      <ul className="mt-auto flex flex-col gap-1 pt-4">
        <li>
          <NavItemLink item={settings} compact={compact} onNavigate={onNavigate} />
        </li>
      </ul>
    </nav>
  );
}

/** Dismissible "Reconnexion requise" banner at the top of main (§6.4). */
function ReauthBanner() {
  const { t } = useTranslation();
  const { state, openReauth } = useSync();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (state.phase !== 'reauth') setDismissed(false);
  }, [state.phase]);
  if (state.phase !== 'reauth' || dismissed) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-destructive-subtle px-4 py-3 text-destructive-subtle-foreground">
      <Icon icon={LockKeyIcon} className="shrink-0" />
      <p className="min-w-0 flex-1 text-body-sm font-semibold">{t('sync.banner.reauth')}</p>
      <Button variant="primary" onClick={openReauth}>
        {t('sync.actions.reconnect')}
      </Button>
      <Button variant="ghost" size="icon" aria-label={t('sync.banner.dismiss')} onClick={() => setDismissed(true)} className="hover:bg-card">
        <Icon icon={Cancel01Icon} />
      </Button>
    </div>
  );
}

function Header({ onOpenDrawer, railExpanded, onToggleRail, menuRef }: { onOpenDrawer: () => void; railExpanded: boolean; onToggleRail: () => void; menuRef: React.RefObject<HTMLButtonElement | null> }) {
  const { t } = useTranslation();
  const { title, subtitle } = usePageTitleValue();
  return (
    <header
      className={cn(
        // phone: sticky 56px card bar
        'sticky top-0 z-30 -mx-4 flex h-14 items-center gap-1 bg-card px-2 dark:border-b dark:border-border',
        // md+: transparent header row
        'md:static md:mx-0 md:h-auto md:min-h-[2.875rem] md:gap-3 md:bg-transparent md:px-0 md:dark:border-0',
      )}
    >
      <Button ref={menuRef} variant="ghost" size="icon" aria-label={t('shell.openMenu')} aria-haspopup="dialog" onClick={onOpenDrawer} className="md:hidden">
        <Icon icon={Menu01Icon} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={railExpanded ? t('shell.collapseSidebar') : t('shell.expandSidebar')}
        aria-expanded={railExpanded}
        onClick={onToggleRail}
        className="hidden md:inline-flex lg:hidden"
      >
        <Icon icon={SidebarLeftIcon} />
      </Button>
      <div className="flex min-w-0 flex-1 flex-col">
        <h1 className="truncate text-subsection md:line-clamp-2 md:text-title md:whitespace-normal">{title}</h1>
        {subtitle && <p className="hidden text-body-sm text-muted-foreground md:line-clamp-2">{subtitle}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1 md:gap-3">
        <SyncPill />
        <SearchBox className="hidden w-[17.5rem] xl:block" />
        <SearchButton className="hidden md:inline-flex xl:hidden" />
        <span className="hidden md:inline-flex">
          <NotificationsButton />
        </span>
        <span className="md:hidden">
          <AccountMenu size={36} />
        </span>
        <span className="hidden md:inline-flex">
          <AccountMenu />
        </span>
      </div>
    </header>
  );
}

function ShellLayout() {
  const { t } = useTranslation();
  const [drawer, setDrawer] = useState(false);
  const [railExpanded, setRailExpanded] = useState(false);
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  // Close the drawer / rail on navigation.
  useEffect(() => {
    setDrawer(false);
    setRailExpanded(false);
  }, [location.pathname]);

  return (
    <div className="min-h-dvh bg-background">
      <SkipLink />
      <SyncLiveRegions />
      <RealtimeChat />
      <div className="mx-auto flex w-full max-w-[1600px] gap-5 px-4 md:p-5">
        {/* Sidebar: rail on md, full on lg+ */}
        <div
          className={cn(
            'sticky top-5 hidden h-[calc(100dvh-2.5rem)] shrink-0 flex-col gap-6 overflow-y-auto rounded-3xl bg-card py-6 md:flex dark:border dark:border-border',
            railExpanded ? 'w-60 px-4' : 'w-[4.75rem] px-3 lg:w-60 lg:px-4',
          )}
        >
          <div className={cn('flex items-center', railExpanded ? '' : 'justify-center lg:justify-start')}>
            <span className={cn(railExpanded ? 'inline-flex' : 'hidden lg:inline-flex')}>
              <Logo />
            </span>
            <span className={cn(railExpanded ? 'hidden' : 'inline-flex lg:hidden')}>
              <LogoMark />
              <span className="sr-only">{t('common.appName')}</span>
            </span>
          </div>
          <div className={cn('flex flex-1 flex-col', railExpanded ? '' : 'lg:hidden')}>
            {railExpanded ? <NavList /> : <NavList compact />}
          </div>
          {!railExpanded && (
            <div className="hidden flex-1 flex-col lg:flex">
              <NavList />
            </div>
          )}
          <div className={cn(railExpanded ? 'block' : 'hidden lg:block')}>
            <SyncCard />
          </div>
        </div>

        {/* Phone drawer */}
        <RDialog.Root open={drawer} onOpenChange={setDrawer}>
          <SheetContent
            title={t('shell.mainNav')}
            onCloseAutoFocus={(e) => {
              // Return focus to the menu button (unless we navigated away).
              e.preventDefault();
              if (menuRef.current?.offsetParent) menuRef.current.focus();
              else mainRef.current?.focus();
            }}
          >
            <Logo />
            <SearchBox onDone={() => setDrawer(false)} />
            <NavList onNavigate={() => setDrawer(false)} />
            <SyncCard />
          </SheetContent>
        </RDialog.Root>

        <div className="flex min-w-0 flex-1 flex-col gap-5 pb-10">
          <Header onOpenDrawer={() => setDrawer(true)} railExpanded={railExpanded} onToggleRail={() => setRailExpanded((v) => !v)} menuRef={menuRef} />
          <main id="main" ref={mainRef} tabIndex={-1} className="flex min-w-0 flex-col gap-5 outline-none">
            <AnnouncementBanner />
            <ReauthBanner />
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}

export function AppShell() {
  return (
    <PageTitleProvider>
      {/* Calls (ADR-010) live above the routes: a call survives navigation. */}
      <CallProvider>
        <ShellLayout />
      </CallProvider>
    </PageTitleProvider>
  );
}
