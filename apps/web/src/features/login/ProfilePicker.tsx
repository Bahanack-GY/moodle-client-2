/**
 * Desktop: "Qui utilise cet appareil ?" (spec §7.4). Arrow Up/Down move
 * between profiles, Enter selects. Removing a profile asks for that profile's
 * password (DELETE /profiles/:id is "own profile only" in the contract).
 */
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { LocalProfileDto } from '@mc/types';
import { ArrowRight01Icon, CloudUploadIcon, Delete02Icon, MoreVerticalIcon, UserAdd01Icon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { tokenStore } from '../../api/client.ts';
import { loginError } from '../../auth/login-errors.ts';
import { Button } from '../../components/ui/button.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Avatar, Chip } from '../../components/ui/misc.tsx';
import { ConfirmDialog, Menu, MenuContent, MenuItem, MenuTrigger } from '../../components/ui/overlay.tsx';
import { TextField } from '../../components/ui/field.tsx';
import { firstName } from '../../lib/utils.ts';
import { formatShortDate, formatTime } from '../../lib/format.ts';
import { PasswordToggle } from './PasswordToggle.tsx';

export function ProfilePicker({
  profiles,
  onSelect,
  onAddAccount,
}: {
  profiles: LocalProfileDto[];
  onSelect: (p: LocalProfileDto) => void;
  onAddAccount: () => void;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLUListElement>(null);
  const [removing, setRemoving] = useState<LocalProfileDto | null>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[data-profile-button]');
    if (!buttons?.length) return;
    const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return (
    <div className="flex flex-col gap-4">
      <ul ref={listRef} role="list" aria-label={t('auth.profiles.listLabel')} className="-m-1.5 flex max-h-[26rem] flex-col gap-2 overflow-y-auto p-1.5">
        {profiles.map((p, i) => {
          const role = t(`common.role.${p.role}`);
          const meta = p.lastLoginAt
            ? t('auth.profiles.meta', { role, date: formatShortDate(p.lastLoginAt), time: formatTime(p.lastLoginAt) })
            : t('auth.profiles.metaNever', { role });
          return (
            <li key={p.id} className="flex items-center gap-2">
              <button
                type="button"
                data-profile-button
                autoFocus={i === 0}
                onClick={() => onSelect(p)}
                onKeyDown={(e) => onKeyDown(e, i)}
                className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl bg-muted px-3 py-2 text-start transition-colors hover:bg-primary-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Avatar name={p.name} size={44} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body font-bold">
                    <span className="sr-only">{t('auth.profiles.selectProfile', { name: '' }).trim()}</span> {p.name}
                  </span>
                  <span className="line-clamp-2 text-caption text-muted-foreground">{meta}</span>
                </span>
                {p.pendingCount > 0 && (
                  <Chip tone="warning" icon={CloudUploadIcon} className="hidden sm:inline-flex">
                    {t('auth.profiles.pending', { count: p.pendingCount })}
                  </Chip>
                )}
                {p.pendingCount > 0 && (
                  <span className="sr-only sm:hidden">{t('auth.profiles.pendingLabel', { count: p.pendingCount })}</span>
                )}
                <Icon icon={ArrowRight01Icon} className="shrink-0 text-muted-foreground" />
              </button>
              <Menu>
                <MenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={t('auth.profiles.options', { name: p.name })}>
                    <Icon icon={MoreVerticalIcon} />
                  </Button>
                </MenuTrigger>
                <MenuContent>
                  <MenuItem icon={Delete02Icon} destructive onSelect={() => setRemoving(p)}>
                    {t('auth.profiles.remove')}
                  </MenuItem>
                </MenuContent>
              </Menu>
            </li>
          );
        })}
      </ul>
      <Button variant="outline" onClick={onAddAccount} className="self-start">
        <Icon icon={UserAdd01Icon} />
        {t('auth.profiles.useAnother')}
      </Button>
      <RemoveProfileDialog profile={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

function RemoveProfileDialog({ profile, onClose }: { profile: LocalProfileDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setPassword('');
    setError(null);
    onClose();
  };

  async function confirm() {
    if (!profile) return;
    if (!password) {
      setError(t('auth.validation.passwordRequired'));
      return;
    }
    setBusy(true);
    try {
      const res = await endpoints.localLogin({ profileId: profile.id, password });
      tokenStore.set(res.accessToken, false);
      await endpoints.deleteProfile(profile.id);
      toast.success(t('auth.profiles.removed'));
      await qc.invalidateQueries({ queryKey: qk.profiles });
      close();
    } catch (e) {
      setError(loginError(t, e, { hasLocalProfiles: true, localLogin: true, online: navigator.onLine }).message);
      setPassword('');
    } finally {
      tokenStore.clear();
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={!!profile}
      onOpenChange={(o) => !o && close()}
      title={profile ? t('auth.profiles.removeTitle', { name: firstName(profile.name) }) : ''}
      description={t('auth.profiles.removeBody')}
      confirmLabel={t('auth.profiles.removeConfirm')}
      destructive
      busy={busy}
      onConfirm={() => void confirm()}
    >
      {profile && profile.pendingCount > 0 && (
        <p className="rounded-lg bg-destructive-subtle p-3 text-body-sm font-semibold text-destructive-subtle-foreground">
          {t('auth.profiles.removeLost', { count: profile.pendingCount })}
        </p>
      )}
      <TextField
        label={t('auth.profiles.removePassword')}
        type={show ? 'text' : 'password'}
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={error}
        trailing={<PasswordToggle shown={show} onToggle={() => setShow((s) => !s)} />}
      />
    </ConfirmDialog>
  );
}
