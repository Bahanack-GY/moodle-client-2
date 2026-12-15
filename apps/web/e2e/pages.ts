import type { Page } from '@playwright/test';
import { loginDesktop, loginWeb, type Who } from './helpers.ts';

export interface Screen {
  name: string;
  /** How to sign in first (none = public page). */
  auth: { client: 'web'; who: Who } | { client: 'desktop'; name?: string } | null;
  path: string;
  /** Extra step before the capture (open a popover, etc.). */
  prepare?: (page: Page) => Promise<void>;
}

export const SCREENS: Screen[] = [
  { name: 'login-web', auth: null, path: '/login' },
  { name: 'login-desktop-profiles', auth: null, path: '/login?client=desktop' },
  { name: 'dashboard-student', auth: { client: 'web', who: 'etu.mbarga' }, path: '/' },
  { name: 'dashboard-teacher', auth: { client: 'web', who: 'prof.ngono' }, path: '/' },
  { name: 'dashboard-desktop-sync', auth: { client: 'desktop' }, path: '/' },
  { name: 'courses', auth: { client: 'desktop' }, path: '/courses' },
  { name: 'course-detail', auth: { client: 'desktop' }, path: '/courses/c-ihm' },
  { name: 'assignments', auth: { client: 'web', who: 'etu.mbarga' }, path: '/assignments' },
  { name: 'assignment-detail', auth: { client: 'web', who: 'etu.mbarga' }, path: '/assignments/a-ihm-heur' },
  { name: 'assignments-teacher', auth: { client: 'web', who: 'prof.ngono' }, path: '/assignments' },
  { name: 'grading-teacher', auth: { client: 'web', who: 'prof.ngono' }, path: '/assignments/a-ihm-heur' },
  { name: 'grades', auth: { client: 'web', who: 'etu.mbarga' }, path: '/grades' },
  { name: 'grades-teacher', auth: { client: 'web', who: 'prof.ngono' }, path: '/grades' },
  { name: 'calendar', auth: { client: 'web', who: 'etu.mbarga' }, path: '/calendar' },
  { name: 'media', auth: { client: 'desktop' }, path: '/media' },
  { name: 'messages', auth: { client: 'web', who: 'etu.mbarga' }, path: '/messages/dm%3A31%3A32' },
  { name: 'settings', auth: { client: 'desktop' }, path: '/settings' },
  { name: 'profile', auth: { client: 'web', who: 'etu.mbarga' }, path: '/profile' },
  { name: 'quizzes', auth: { client: 'web', who: 'etu.mbarga' }, path: '/quizzes' },
  {
    name: 'quiz-player',
    auth: { client: 'web', who: 'etu.mbarga' },
    path: '/quizzes/q-ihm-heur',
    prepare: async (page) => {
      await page.getByRole('button', { name: /^(Commencer|Reprendre|Continuer)$/ }).first().click();
      await page.locator('.quiz-question input[type=radio]').first().waitFor();
    },
  },
  { name: 'quiz-conflict', auth: { client: 'web', who: 'etu.mbarga' }, path: '/quizzes/q-ihm-personas' },
  {
    name: 'quiz-review',
    auth: { client: 'web', who: 'etu.mbarga' },
    path: '/quizzes/q-ihm-heur',
    prepare: async (page) => {
      await page.getByRole('button', { name: /^(Commencer|Reprendre|Continuer)$/ }).first().click();
      await page.locator('.quiz-question input[type=radio]').first().check();
      await page.getByRole('button', { name: 'Terminer et envoyer' }).click();
      await page.getByRole('alertdialog').waitFor();
    },
  },
  // Teacher authoring (ADR-011).
  { name: 'course-detail-teacher', auth: { client: 'web', who: 'prof.ngono' }, path: '/courses/c-ihm' },
  {
    name: 'add-content-chooser',
    auth: { client: 'web', who: 'prof.ngono' },
    path: '/courses/c-gl',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Ajouter du contenu' }).first().click();
      await page.getByRole('dialog', { name: 'Ajouter du contenu' }).waitFor();
    },
  },
  { name: 'quiz-editor-new', auth: { client: 'web', who: 'prof.ngono' }, path: '/courses/c-ihm/quizzes/new?section=c-ihm-s5' },
  {
    name: 'quiz-editor-edit',
    auth: { client: 'web', who: 'prof.ngono' },
    path: '/courses/c-ihm/quizzes/c-ihm-s3-m3/edit',
    prepare: async (page) => {
      await page.getByRole('heading', { level: 2, name: 'Question 1' }).waitFor();
    },
  },
  {
    name: 'new-message-picker',
    auth: { client: 'web', who: 'etu.mbarga' },
    path: '/messages',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Nouveau message' }).click();
      await page.getByRole('option').first().waitFor();
    },
  },
  { name: 'dashboard-admin', auth: { client: 'web', who: 'admin' }, path: '/' },
  { name: 'admin-overview', auth: { client: 'web', who: 'admin' }, path: '/admin' },
  { name: 'admin-users', auth: { client: 'web', who: 'admin' }, path: '/admin/users' },
  { name: 'admin-config', auth: { client: 'web', who: 'admin' }, path: '/admin/config' },
  { name: 'admin-readonly', auth: { client: 'web', who: 'adm.kamga' }, path: '/admin/users' },
  { name: 'admin-forbidden', auth: { client: 'web', who: 'etu.mbarga' }, path: '/admin' },
  { name: 'reauth-s11', auth: { client: 'web', who: 'etu.fotso' }, path: '/courses' },
  // Self-registration (ADR-013).
  { name: 'register-choice', auth: null, path: '/register' },
  { name: 'register-student', auth: null, path: '/register/student' },
  { name: 'register-teacher', auth: null, path: '/register/teacher' },
  {
    name: 'register-teacher-errors',
    auth: null,
    path: '/register/teacher',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Envoyer ma candidature' }).click();
      await page.getByText('Ajoutez ce document.').first().waitFor();
    },
  },
  { name: 'register-teacher-sent', auth: null, path: '/register/teacher/sent' },
  {
    name: 'login-registration-pending',
    auth: null,
    path: '/login',
    prepare: async (page) => {
      await page.getByLabel('Nom d’utilisateur', { exact: true }).fill('ens.atangana');
      await page.getByLabel('Mot de passe', { exact: true }).fill('Atangana_2026!');
      await page.getByRole('button', { name: 'Se connecter' }).click();
      await page.getByText(/en cours d’examen/).waitFor();
    },
  },
  { name: 'catalogue', auth: { client: 'web', who: 'etu.mbarga' }, path: '/courses/catalogue' },
  {
    name: 'catalogue-request-dialog',
    auth: { client: 'web', who: 'etu.mbarga' },
    path: '/courses/catalogue',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Demander l’inscription à Intelligence artificielle' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
  {
    name: 'catalogue-my-requests',
    auth: { client: 'web', who: 'etu.mbarga' },
    path: '/courses/catalogue',
    prepare: async (page) => {
      await page.getByRole('tab', { name: /Mes demandes/ }).click();
    },
  },
  {
    name: 'course-enrolment-requests',
    auth: { client: 'web', who: 'prof.ngono' },
    path: '/courses/c-ihm',
    prepare: async (page) => {
      await page.getByRole('tab', { name: /Demandes d’inscription/ }).click();
      await page.getByRole('button', { name: 'Accepter Brice Tchoua' }).waitFor();
    },
  },
  // ADR-014: the Demandes page and enrolment periods.
  { name: 'demandes-teacher', auth: { client: 'web', who: 'prof.ngono' }, path: '/demandes' },
  {
    name: 'demandes-selection',
    auth: { client: 'web', who: 'prof.ngono' },
    path: '/demandes?course=101',
    prepare: async (page) => {
      await page.getByRole('checkbox', { name: /Tout sélectionner/ }).check();
      await page.getByRole('button', { name: 'Accepter la sélection' }).waitFor();
    },
  },
  {
    name: 'demandes-window-dialog',
    auth: { client: 'web', who: 'prof.ngono' },
    path: '/demandes?course=101',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Modifier la période' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
  { name: 'demandes-history', auth: { client: 'web', who: 'prof.ngono' }, path: '/demandes?status=decided' },
  { name: 'demandes-admin', auth: { client: 'web', who: 'admin' }, path: '/demandes' },
  { name: 'admin-teacher-applications', auth: { client: 'web', who: 'admin' }, path: '/admin/teacher-applications' },
  {
    name: 'admin-teacher-application-detail',
    auth: { client: 'web', who: 'admin' },
    path: '/admin/teacher-applications',
    prepare: async (page) => {
      await page.getByRole('link', { name: 'Examiner la demande de Rose Atangana' }).first().click();
      await page.getByRole('button', { name: 'Afficher cni-atangana.png' }).click();
      await page.getByRole('img', { name: /cni-atangana\.png/ }).waitFor();
    },
  },
  {
    name: 'admin-teacher-application-approve',
    auth: { client: 'web', who: 'admin' },
    path: '/admin/teacher-applications',
    prepare: async (page) => {
      await page.getByRole('link', { name: 'Examiner la demande de Rose Atangana' }).first().click();
      await page.getByRole('button', { name: 'Approuver' }).click();
      await page.getByRole('dialog').getByRole('checkbox').first().waitFor();
    },
  },
];

export async function open(page: Page, s: Screen) {
  if (s.auth?.client === 'web') await loginWeb(page, s.auth.who);
  else if (s.auth?.client === 'desktop') await loginDesktop(page, s.auth.name);
  await page.goto(s.path);
}
