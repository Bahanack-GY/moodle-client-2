import { execFileSync } from 'node:child_process';
import { expect, test as base, type Page } from '@playwright/test';

export const API = process.env.E2E_API ?? 'http://localhost:5000/api/v1';

export const ACCOUNTS = {
  student: { username: 'etu.mbarga', password: 'Etu_Dev_2026!', name: 'Aïcha Mbarga' },
  teacher: { username: 'prof.ngono', password: 'Prof_Dev_2026!', name: 'Paul Ngono' },
  admin: { username: 'admin', password: process.env.MOODLE_ADMIN_PASSWORD ?? 'Moodle_Dev_2026!', name: 'Admin User' },
} as const;
export type Account = { username: string; password: string; name: string };

/** A short id that makes this run's data easy to spot (and never collide). */
export const RUN = Math.random().toString(36).slice(2, 7);

// ------------------------------------------------------------------ API helpers (setup/verification only)

export async function call<T = unknown>(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<{ status: number; body: T }> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

export async function apiToken(a: Account): Promise<string> {
  const r = await call<{ accessToken: string }>('POST', '/auth/login', { body: { username: a.username, password: a.password } });
  if (r.status !== 200) throw new Error(`login ${a.username}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.accessToken;
}

let freshStudent: Account | undefined;
/**
 * A new Moodle student enrolled in IHM and GL, created once per run through the
 * admin console API. Write-heavy tests use it: the dev Moodle keeps state, and
 * a finalised submission or quiz attempt can't be redone by the same student.
 */
export async function getFreshStudent(): Promise<Account> {
  if (freshStudent) return freshStudent;
  const admin = await apiToken(ACCOUNTS.admin);
  let courses = await call<{ shortname: string; moodleId: number }[]>('GET', '/admin/courses', { token: admin });
  if (courses.status !== 200) {
    // No server token yet (fresh central DB): read the dev one from Moodle's database.
    const token = execFileSync('docker', ['compose', 'exec', '-T', 'moodle-db', 'psql', '-U', 'moodle', '-d', 'moodle', '-At', '-c',
      "SELECT t.token FROM mdl_external_tokens t JOIN mdl_external_services s ON s.id = t.externalserviceid WHERE s.shortname = 'moodle_client_admin' ORDER BY t.id LIMIT 1;"]).toString().trim();
    await call('PUT', '/admin/config/server-token', { token: admin, body: { token } });
    courses = await call('GET', '/admin/courses', { token: admin });
  }
  const ids = courses.body.filter((c) => ['IHM', 'GL'].includes(c.shortname)).map((c) => c.moodleId);
  const acc = { username: `etu.ui${RUN}`, password: 'Etu_Ui_2026!', name: `Étudiant UI ${RUN}` };
  const r = await call<{ warning: string | null }>('POST', '/admin/moodle-users', {
    token: admin,
    body: { username: acc.username, password: acc.password, firstname: 'Étudiant', lastname: `UI ${RUN}`, email: `${acc.username}@ens.example`, role: 'STUDENT', enrolInMoodleCourseIds: ids },
  });
  if (r.status !== 201 || r.body.warning) throw new Error(`fresh student: ${r.status} ${JSON.stringify(r.body)}`);
  freshStudent = acc;
  return acc;
}

// ------------------------------------------------------------------ UI helpers

/** Signs in through the real login form (web client). */
export async function login(page: Page, a: Account) {
  await page.goto('/login');
  await page.getByLabel(/^Nom d.utilisateur$/).fill(a.username);
  await page.getByLabel(/^Mot de passe$/).fill(a.password);
  await page.getByRole('button', { name: /^Se connecter$/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 });
  await expect(page.getByRole('main')).toBeVisible();
}

/** Main navigation entry (sidebar), whatever its badge says ("Devoirs, 1 à rendre"). */
export function nav(page: Page, name: RegExp) {
  return page.getByRole('navigation').first().getByRole('link', { name });
}

export async function expectToast(page: Page, text: RegExp) {
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible();
}

// ------------------------------------------------------------------ guard: no crash, no server error

/**
 * Every test fails on an uncaught page error or a 5xx from the API: those are
 * bugs even when the screen happens to look right.
 */
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
      page.on('response', (r) => {
        if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
      });
      await use();
      expect(problems, problems.join('\n')).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
