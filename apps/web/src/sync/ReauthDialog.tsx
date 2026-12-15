/**
 * S11 "Reconnexion requise": Moodle rejected the stored token. The user types
 * their password again; the page underneath stays as it is and no local data
 * is touched. Username is read-only; no server is shown.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertCircleIcon, LockKeyIcon } from '@hugeicons/core-free-icons';
import type { AuthUser } from '@mc/types';
import { endpoints } from '../api/endpoints.ts';
import { loginError } from '../auth/login-errors.ts';
import { Dialog, DialogContent, DialogFooter } from '../components/ui/overlay.tsx';
import { Button } from '../components/ui/button.tsx';
import { TextField } from '../components/ui/field.tsx';
import { Icon, Spinner } from '../components/ui/icon.tsx';
import { Avatar } from '../components/ui/misc.tsx';
import { PasswordToggle } from '../features/login/PasswordToggle.tsx';

export function ReauthDialog({
  open,
  onOpenChange,
  username,
  name,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  username: string;
  name: string;
  onSuccess: (u: AuthUser | null) => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pwRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setPassword('');
      setFieldError(null);
      setFormError(null);
      setShow(false);
    }
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!password) {
      setFieldError(t('auth.validation.passwordRequired'));
      pwRef.current?.focus();
      return;
    }
    setFieldError(null);
    setBusy(true);
    try {
      const res = await endpoints.reconnect(password);
      onOpenChange(false);
      toast.success(t('auth.reauth.success'));
      onSuccess(res && typeof res === 'object' && 'id' in res ? res : null);
    } catch (err) {
      const v = loginError(t, err, { hasLocalProfiles: false, localLogin: false, online: navigator.onLine });
      setFormError(v.message);
      if (v.credentials) {
        setPassword('');
        pwRef.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={
          <span className="flex items-center gap-2">
            <Icon icon={LockKeyIcon} className="text-destructive" />
            {t('auth.reauth.title')}
          </span>
        }
        description={t('auth.reauth.body')}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          pwRef.current?.focus();
        }}
      >
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="flex items-start gap-2 rounded-lg bg-destructive-subtle p-3 text-body-sm text-destructive-subtle-foreground">
              <Icon icon={AlertCircleIcon} size={20} className="mt-px shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          <div className="flex items-center gap-3 rounded-xl bg-muted p-3">
            <Avatar name={name} size={40} />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-body-sm font-bold">{name}</span>
              <span className="truncate text-caption text-muted-foreground">{username}</span>
            </div>
          </div>
          {/* Hidden username for password managers. */}
          <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
          <TextField
            ref={pwRef}
            label={t('auth.login.password')}
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={fieldError}
            readOnly={busy}
            trailing={<PasswordToggle shown={show} onToggle={() => setShow((s) => !s)} />}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('auth.reauth.later')}
            </Button>
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
              {busy ? <Spinner size={18} /> : null}
              {busy ? t('auth.reauth.submitting') : t('auth.reauth.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
