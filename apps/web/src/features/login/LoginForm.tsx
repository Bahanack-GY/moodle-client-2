/**
 * Sign-in form (spec §7.3 / §7.5). One component for:
 *  - web:      POST /auth/login {username,password}
 *  - add:      desktop "Utiliser un autre compte": POST /profiles then local login
 *  - profile:  desktop offline login with a chosen profile: POST /auth/login {profileId,password}
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalProfileDto } from '@mc/types';
import {
  Alert02Icon,
  AlertCircleIcon,
  ArrowUpRight01Icon,
  Login03Icon,
  RefreshIcon,
  UserIcon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { loginError, type LoginErrorView } from '../../auth/login-errors.ts';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox, TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Avatar } from '../../components/ui/misc.tsx';
import { Tooltip } from '../../components/ui/overlay.tsx';
import { moodleUrl } from '../../lib/moodle-url.ts';
import { PasswordToggle } from './PasswordToggle.tsx';

export type LoginMode = 'web' | 'add' | 'profile';

export interface LoginFormProps {
  mode: LoginMode;
  profile?: LocalProfileDto | null;
  /** Desktop: ≥1 local profile exists (offline entry + error wording). */
  hasLocalProfiles?: boolean;
  onShowProfiles?: () => void;
  /** Shown above the form (e.g. "session expired"). */
  notice?: string | null;
}

export function LoginForm({ mode, profile, hasLocalProfiles = false, onShowProfiles, notice }: LoginFormProps) {
  const { t } = useTranslation();
  const { signIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false); // decision 4: unchecked on shared lab machines
  const [show, setShow] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [errors, setErrors] = useState<{ username?: string; password?: string }>({});
  const [formError, setFormError] = useState<LoginErrorView | null>(null);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const userRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // Initial focus: username, or password when the identity is known.
  useEffect(() => {
    (mode === 'profile' ? pwRef : userRef).current?.focus();
  }, [mode, profile?.id]);

  const onPwKey = (e: KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState?.('CapsLock') ?? false);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const next: typeof errors = {};
    if (mode !== 'profile' && !username.trim()) next.username = t('auth.validation.usernameRequired');
    if (!password) next.password = t('auth.validation.passwordRequired');
    setErrors(next);
    if (next.username || next.password) {
      setFormError(null);
      (next.username ? userRef : pwRef).current?.focus();
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      if (mode === 'web') {
        const res = await endpoints.login({ username: username.trim(), password });
        signIn(res, { remember });
      } else if (mode === 'add') {
        const p = await endpoints.createProfile({ username: username.trim(), password });
        const res = await endpoints.localLogin({ profileId: p.id, password });
        signIn(res, { remember, profileId: p.id });
      } else if (profile) {
        const res = await endpoints.localLogin({ profileId: profile.id, password });
        signIn(res, { remember, profileId: profile.id });
      }
    } catch (err) {
      const v = loginError(t, err, { hasLocalProfiles, localLogin: mode === 'profile', online });
      setFormError(v);
      if (v.credentials) {
        // Keep the username, clear + focus the password.
        setPassword('');
        setTimeout(() => pwRef.current?.focus(), 0);
      } else {
        setTimeout(() => errorRef.current?.focus(), 0);
      }
    } finally {
      setBusy(false);
    }
  }

  const forgotHref = moodleUrl('/login/forgot_password.php');
  const changePwHref = moodleUrl('/login/change_password.php');

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-describedby={formError ? 'login-form-error' : undefined}>
      {notice && !formError && (
        <div role="status" className="flex items-start gap-2 rounded-lg bg-info-subtle p-3 text-body-sm text-info-subtle-foreground">
          <Icon icon={AlertCircleIcon} size={20} className="mt-px shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {formError && (
        <div
          ref={errorRef}
          id="login-form-error"
          role="alert"
          tabIndex={-1}
          className={
            formError.pending
              ? 'flex flex-col gap-3 rounded-lg bg-info-subtle p-3 text-info-subtle-foreground outline-none'
              : 'flex flex-col gap-3 rounded-lg bg-destructive-subtle p-3 text-destructive-subtle-foreground outline-none'
          }
        >
          <div className="flex items-start gap-2 text-body-sm">
            <Icon icon={AlertCircleIcon} size={20} className="mt-px shrink-0" />
            <div className="flex flex-col gap-0.5">
              <span>{formError.message}</span>
              {formError.code && <span className="text-caption">{t('common.errorCode', { code: formError.code })}</span>}
            </div>
          </div>
          {(formError.retryable || formError.offerOffline || (formError.openMoodle && changePwHref)) && (
            <div className="flex flex-wrap gap-2">
              {formError.offerOffline && onShowProfiles && (
                <Button variant="primary" size="sm" onClick={onShowProfiles}>
                  {t('auth.login.continueOffline')}
                </Button>
              )}
              {formError.retryable && (
                <Button variant={formError.offerOffline ? 'secondary' : 'outline'} size="sm" onClick={() => void submit()} className={formError.offerOffline ? '' : 'border-destructive-subtle-foreground text-destructive-subtle-foreground hover:bg-card'}>
                  <Icon icon={RefreshIcon} size={18} />
                  {t('common.retry')}
                </Button>
              )}
              {formError.openMoodle && changePwHref && (
                <a href={changePwHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 font-semibold underline">
                  {t('errors.login.openMoodle')}
                  <Icon icon={ArrowUpRight01Icon} size={14} />
                  <span className="sr-only">{t('auth.login.forgotNewTab')}</span>
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {mode === 'profile' && profile ? (
        <div className="flex items-center gap-3 rounded-xl bg-muted p-3">
          <Avatar name={profile.name} size={44} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body font-bold">{profile.name}</span>
            <span className="truncate text-caption text-muted-foreground">{profile.username}</span>
          </div>
          {onShowProfiles && (
            <Button variant="link" onClick={onShowProfiles} className="min-h-11 shrink-0 px-2">
              {t('auth.login.notYou')}
            </Button>
          )}
          <input type="text" name="username" autoComplete="username" value={profile.username} readOnly hidden />
        </div>
      ) : (
        <TextField
          ref={userRef}
          id="login-username"
          label={t('auth.login.username')}
          placeholder={t('auth.login.usernamePlaceholder')}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputSize="lg"
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            if (errors.username) setErrors((x) => ({ ...x, username: undefined }));
          }}
          readOnly={busy}
          error={errors.username}
          trailing={
            <span className="inline-flex size-11 items-center justify-center text-muted-foreground">
              <Icon icon={UserIcon} />
            </span>
          }
        />
      )}

      <TextField
        ref={pwRef}
        id="login-password"
        label={t('auth.login.password')}
        placeholder={t('auth.login.passwordPlaceholder')}
        type={show ? 'text' : 'password'}
        autoComplete="current-password"
        inputSize="lg"
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          if (errors.password) setErrors((x) => ({ ...x, password: undefined }));
        }}
        onKeyDown={onPwKey}
        onKeyUp={onPwKey}
        readOnly={busy}
        error={errors.password}
        description={
          capsLock ? (
            <span className="flex items-center gap-1.5 font-semibold text-warning">
              <Icon icon={Alert02Icon} size={16} />
              {t('auth.login.capsLock')}
            </span>
          ) : undefined
        }
        trailing={<PasswordToggle shown={show} onToggle={() => setShow((s) => !s)} />}
      />

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Checkbox label={t('auth.login.remember')} checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        {forgotHref &&
          (online ? (
            <a
              href={forgotHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1 text-body-sm font-semibold text-primary hover:underline"
            >
              {t('auth.login.forgot')}
              <Icon icon={ArrowUpRight01Icon} size={14} />
              <span className="sr-only">{t('auth.login.forgotNewTab')}</span>
            </a>
          ) : (
            <Tooltip content={t('common.requiresInternet')}>
              <span
                role="link"
                aria-disabled="true"
                tabIndex={0}
                className="inline-flex min-h-11 cursor-not-allowed items-center gap-1 text-body-sm font-semibold text-muted-foreground"
              >
                {t('auth.login.forgot')}
                <Icon icon={ArrowUpRight01Icon} size={14} />
              </span>
            </Tooltip>
          ))}
      </div>

      <Button type="submit" size="lg" className="w-full shadow-cta" disabled={busy} aria-busy={busy || undefined}>
        {busy ? <Spinner /> : <Icon icon={Login03Icon} />}
        {busy ? t('auth.login.submitting') : mode === 'add' ? t('auth.profiles.addSubmit') : t('auth.login.submit')}
      </Button>

      {mode !== 'profile' && hasLocalProfiles && onShowProfiles && (
        <p className="text-center text-body-sm text-muted-foreground">
          {t('auth.login.noConnection')}{' '}
          <Button variant="link" onClick={onShowProfiles} className="inline font-bold">
            {t('auth.login.continueOffline')}
          </Button>
        </p>
      )}
    </form>
  );
}
