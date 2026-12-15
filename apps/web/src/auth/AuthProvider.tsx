import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiErrorCode, UserRole, type AuthUser, type LoginResponse } from '@mc/types';
import { isApiError, onApiEvent, tokenStore } from '../api/client.ts';
import { endpoints } from '../api/endpoints.ts';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  status: Status;
  user: AuthUser | null;
  /** Desktop: the local profile used to sign in (for "Changer de profil"). */
  profileId: string | null;
  /** True when the session ended on its own (expired token), for a notice on /login. */
  expired: boolean;
  signIn: (res: LoginResponse, opts: { remember: boolean; profileId?: string | null }) => void;
  signOut: () => void;
  setUser: (u: AuthUser) => void;
  isTeacher: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const PROFILE_KEY = 'mc:profile';

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<Status>(() => (tokenStore.get() ? 'loading' : 'anonymous'));
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [expired, setExpired] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(PROFILE_KEY);
    } catch {
      return null;
    }
  });

  // Restore the session from a stored token.
  useEffect(() => {
    if (status !== 'loading') return;
    let cancelled = false;
    endpoints
      .me()
      .then((u) => {
        if (cancelled) return;
        setUserState(u);
        setStatus('authenticated');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        // Invalid/expired token, or no backend to verify it against (web has
        // no offline mode): start from the sign-in screen.
        if (isApiError(e) && e.code === ApiErrorCode.UNAUTHENTICATED) setExpired(true);
        tokenStore.clear();
        setStatus('anonymous');
      });
    return () => {
      cancelled = true;
    };
  }, [status]);

  const signOut = useCallback(() => {
    tokenStore.clear();
    try {
      sessionStorage.removeItem(PROFILE_KEY);
    } catch {
      /* ignore */
    }
    setUserState(null);
    setProfileId(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  // Any request answered UNAUTHENTICATED ends the session.
  useEffect(
    () =>
      onApiEvent('unauthenticated', () => {
        if (tokenStore.get() || user) {
          setExpired(true);
          signOut();
        }
      }),
    [signOut, user],
  );

  const signIn = useCallback<AuthContextValue['signIn']>(
    (res, { remember, profileId: pid }) => {
      tokenStore.set(res.accessToken, remember);
      try {
        if (pid) sessionStorage.setItem(PROFILE_KEY, pid);
        else sessionStorage.removeItem(PROFILE_KEY);
      } catch {
        /* ignore */
      }
      qc.clear();
      setProfileId(pid ?? null);
      setExpired(false);
      setUserState(res.user);
      setStatus('authenticated');
    },
    [qc],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      profileId,
      expired,
      signIn,
      signOut,
      setUser: setUserState,
      isTeacher: user?.role === UserRole.TEACHER,
    }),
    [status, user, profileId, expired, signIn, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}

/** The signed-in user (inside the authenticated shell only). */
export function useUser(): AuthUser {
  const { user } = useAuth();
  if (!user) throw new Error('useUser without a session');
  return user;
}
