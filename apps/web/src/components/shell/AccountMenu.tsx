import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Logout03Icon, Settings02Icon, UserCircleIcon, UserSwitchIcon } from '@hugeicons/core-free-icons';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, ConfirmDialog } from '../ui/overlay.tsx';
import { Avatar } from '../ui/misc.tsx';
import { useAuth, useUser } from '../../auth/AuthProvider.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { getCapabilities } from '../../runtime.ts';

export function AccountMenu({ size = 46 }: { size?: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useUser();
  const { signOut } = useAuth();
  const { state } = useSync();
  const [confirm, setConfirm] = useState(false);
  const caps = getCapabilities();
  const profiles = useQuery({ queryKey: qk.profiles, queryFn: endpoints.profiles, enabled: caps.localProfiles });
  const canSwitch = caps.localProfiles && (profiles.data?.length ?? 0) > 1;

  const logout = () => {
    signOut();
    navigate('/login', { replace: true });
  };

  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={t('shell.account.menu', { name: user.name })}
            className="inline-flex shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            style={{ width: Math.max(size, 44), height: Math.max(size, 44) }}
          >
            <Avatar name={user.name} size={size} tint="orange" />
          </button>
        </MenuTrigger>
        <MenuContent>
          <MenuLabel>
            <span className="block text-body-sm font-bold text-foreground">{user.name}</span>
            <span className="block">{t(`common.role.${user.role}`)}</span>
          </MenuLabel>
          <MenuSeparator />
          <MenuItem icon={UserCircleIcon} onSelect={() => navigate('/profile')}>
            {t('shell.account.profile')}
          </MenuItem>
          <MenuItem icon={Settings02Icon} onSelect={() => navigate('/settings')}>
            {t('shell.account.settings')}
          </MenuItem>
          {canSwitch && (
            <MenuItem
              icon={UserSwitchIcon}
              onSelect={() => {
                signOut();
                navigate('/login?picker=1', { replace: true });
              }}
            >
              {t('shell.account.switchProfile')}
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon={Logout03Icon} onSelect={() => (state.pendingCount > 0 ? setConfirm(true) : logout())}>
            {t('shell.account.logout')}
          </MenuItem>
        </MenuContent>
      </Menu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('shell.account.logoutConfirmTitle')}
        description={t('shell.account.logoutPending', { count: state.pendingCount })}
        confirmLabel={t('shell.account.logout')}
        onConfirm={logout}
      />
    </>
  );
}
