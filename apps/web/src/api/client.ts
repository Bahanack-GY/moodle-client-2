import { ApiErrorCode, type ApiErrorBody } from '@mc/types';
import { getRuntime } from '../runtime.ts';

/**
 * Thin typed fetch wrapper. Every backend error has the shape ApiErrorBody and
 * the UI acts on `code` (never on `message`, never on HTTP status alone).
 * Network failures (fetch rejects) become code 'NETWORK'.
 */
export type ClientErrorCode = ApiErrorCode | 'NETWORK' | 'UNKNOWN';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ClientErrorCode | string;
  readonly details?: string[];
  constructor(status: number, code: ClientErrorCode | string, message: string, details?: string[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
  get isNetwork() {
    return this.code === 'NETWORK';
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

// ---------------------------------------------------------------------------
// Session token. "Rester connecté" => localStorage, otherwise sessionStorage
// (cleared when the browser/app closes — the default on shared lab machines).
// ---------------------------------------------------------------------------
const TOKEN_KEY = 'mc:token';

export const tokenStore = {
  get(): string | null {
    try {
      return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(token: string, remember: boolean) {
    try {
      this.clear();
      (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
    } catch {
      /* ignore */
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* ignore */
    }
  },
};

// ---------------------------------------------------------------------------
// Global API events: the S11 re-auth dialog and the session-expired redirect
// listen to these, so any screen can hit them and the user stays in place.
// ---------------------------------------------------------------------------
type ApiEvent = 'reauth-required' | 'unauthenticated' | 'network-error' | 'network-ok';
const listeners = new Map<ApiEvent, Set<() => void>>();

export function onApiEvent(ev: ApiEvent, fn: () => void) {
  if (!listeners.has(ev)) listeners.set(ev, new Set());
  listeners.get(ev)!.add(fn);
  return () => {
    listeners.get(ev)?.delete(fn);
  };
}

function emit(ev: ApiEvent) {
  listeners.get(ev)?.forEach((fn) => fn());
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Don't raise global events (used by login/reconnect forms that show errors inline). */
  silent?: boolean;
  /** Override the base (tests). */
  apiBase?: string;
}

export function getApiBase(): string {
  return getRuntime().apiBase;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const base = opts.apiBase ?? getApiBase();
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { method: opts.method ?? 'GET', headers, body, signal: opts.signal });
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    if (!opts.silent) emit('network-error');
    throw new ApiError(0, 'NETWORK', 'Network request failed');
  }
  if (!opts.silent) emit('network-ok');

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown = undefined;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }

  if (!res.ok) {
    const b = (json ?? {}) as Partial<ApiErrorBody>;
    const err = new ApiError(res.status, b.code ?? 'UNKNOWN', b.message ?? res.statusText, b.details);
    if (!opts.silent) {
      if (err.code === ApiErrorCode.MOODLE_REAUTH_REQUIRED) emit('reauth-required');
      if (err.code === ApiErrorCode.UNAUTHENTICATED) emit('unauthenticated');
    }
    throw err;
  }
  return json as T;
}
