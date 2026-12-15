/**
 * ADR-014: the Demandes page (teachers + admins), bulk decisions, history,
 * enrolment periods, and their effect on the student catalogue — against the
 * MSW mocks (state reset between tests).
 */
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { enrolmentWindowStatus } from '@mc/types';
import { tokenStore } from '../../api/client.ts';
import { registrationState } from '../../mocks/data/registration.ts';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

const user = () => userEvent.setup();
const req = (username: string) => registrationState.requests.find((r) => r.requester.username === username)!;

function asAdmin(path: string, who: 'u-admin' | 'u-kamga' = 'u-admin') {
  tokenStore.set(`mock.${who}`, false);
  return renderApp(path);
}

async function call(method: string, path: string, token: string, body?: unknown) {
  const res = await fetch(`http://localhost/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe('enrolmentWindowStatus', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  it('no row or no dates = open; switch off = closed; dates schedule and end it', () => {
    expect(enrolmentWindowStatus(null, now)).toBe('OPEN');
    expect(enrolmentWindowStatus({ open: true, opensAt: null, closesAt: null }, now)).toBe('OPEN');
    expect(enrolmentWindowStatus({ open: false, opensAt: null, closesAt: null }, now)).toBe('CLOSED');
    expect(enrolmentWindowStatus({ open: true, opensAt: '2026-12-20T08:00:00Z', closesAt: null }, now)).toBe('SCHEDULED');
    expect(enrolmentWindowStatus({ open: true, opensAt: null, closesAt: '2026-12-15T12:00:00Z' }, now)).toBe('ENDED');
    expect(enrolmentWindowStatus({ open: true, opensAt: '2026-12-01T08:00:00Z', closesAt: '2026-12-31T18:00:00Z' }, now)).toBe('OPEN');
    // The switch wins over the dates.
    expect(enrolmentWindowStatus({ open: false, opensAt: '2026-12-01T08:00:00Z', closesAt: '2026-12-31T18:00:00Z' }, now)).toBe('CLOSED');
  });
});

describe('Demandes page (teacher)', () => {
  it('sidebar entry with the pending count; lists the requests of every course the teacher teaches (axe)', async () => {
    const u = user();
    renderApp('/', { as: 'prof.ngono' });
    const link = await screen.findByRole('link', { name: /^Demandes, 3 demandes d’inscription à examiner/ });
    // The count left "Mes cours" (it read like a course count).
    expect(screen.getAllByRole('link', { name: 'Mes cours' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /^Mes cours, / })).not.toBeInTheDocument();
    await u.click(link);
    const list = await screen.findByRole('list', { name: 'Demandes en attente' });
    expect(within(list).getByText('Brice Tchoua')).toBeInTheDocument();
    expect(within(list).getByText('Carine Biyong')).toBeInTheDocument();
    // INF 342 is closed by its switch: its pending request is still there to decide.
    expect(within(list).getByText('Yannick Ondoa')).toBeInTheDocument();
    // Not his course (INF 346).
    expect(within(list).queryByText('Aïcha Mbarga')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'En attente (3)' })).toBeChecked();
    await expectNoA11yViolations();
  });

  it('one-click accept, refuse with a reason; rows leave at once and focus moves on', async () => {
    const u = user();
    renderApp('/demandes', { as: 'prof.ngono' });
    const accept = await screen.findByRole('button', { name: 'Accepter Brice Tchoua' });
    await u.click(accept);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Accepter Brice Tchoua' })).not.toBeInTheDocument());
    await waitFor(() => expect(registrationState.enrolled[101]).toContain(61));
    expect(await screen.findByText('Brice Tchoua est inscrit au cours.')).toBeInTheDocument();
    // Focus went to the next row's "Accepter".
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Accepter /));

    await u.click(screen.getByRole('button', { name: 'Refuser Yannick Ondoa' }));
    const dialog = await screen.findByRole('dialog', { name: /Refuser la demande de Yannick Ondoa/ });
    await u.type(within(dialog).getByLabelText('Motif (facultatif)'), 'Prérequis manquant');
    await u.click(within(dialog).getByRole('button', { name: 'Refuser la demande' }));
    await waitFor(() => {
      expect(req('etu.ondoa').status).toBe('REJECTED');
      expect(req('etu.ondoa').reason).toBe('Prérequis manquant');
    });
    expect(screen.queryByText('Yannick Ondoa')).not.toBeInTheDocument();
  });

  it('a refused decision puts the row back with the reason', async () => {
    const u = user();
    renderApp('/demandes', { as: 'prof.ngono' });
    await screen.findByRole('button', { name: 'Accepter Carine Biyong' });
    // Someone else decided it meanwhile: the server answers 409.
    req('etu.biyong').status = 'APPROVED';
    await u.click(screen.getByRole('button', { name: 'Accepter Carine Biyong' }));
    expect(await screen.findByText(/La demande de Carine Biyong n’a pas pu être traitée/)).toBeInTheDocument();
  });

  it('bulk: select all → accept the selection; then refuse a selection with one reason', async () => {
    const u = user();
    renderApp('/demandes?course=101', { as: 'prof.ngono' });
    await screen.findByRole('button', { name: 'Accepter Brice Tchoua' });
    // Course filter: only INF 341 rows.
    expect(screen.queryByText('Yannick Ondoa')).not.toBeInTheDocument();
    await u.click(screen.getByRole('checkbox', { name: 'Tout sélectionner (2)' }));
    expect(screen.getByText('2 demandes sélectionnées')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Accepter la sélection' }));
    await waitFor(() => expect(registrationState.enrolled[101]?.sort()).toEqual([61, 62]));
    expect(await screen.findByText('2 étudiants inscrits.')).toBeInTheDocument();
    expect(await screen.findByText('Aucune demande en attente pour ce cours.')).toBeInTheDocument();

    // All courses again: the INF 342 request, refused through the selection bar.
    await u.selectOptions(screen.getByLabelText('Cours'), '');
    await u.click(await screen.findByRole('checkbox', { name: 'Sélectionner Yannick Ondoa' }));
    await u.click(screen.getByRole('button', { name: 'Refuser la sélection' }));
    const dialog = await screen.findByRole('dialog', { name: /Refuser 1 demande/ });
    await u.type(within(dialog).getByLabelText('Motif (facultatif)'), 'Cours complet');
    await u.click(within(dialog).getByRole('button', { name: 'Refuser la demande' }));
    await waitFor(() => expect(req('etu.ondoa').reason).toBe('Cours complet'));
    expect(await screen.findByText('1 demande refusée.')).toBeInTheDocument();
  });

  it('search by student name (accents ignored) and the history tab with who decided and why', async () => {
    const u = user();
    renderApp('/demandes', { as: 'prof.ngono' });
    await screen.findByRole('button', { name: 'Accepter Brice Tchoua' });
    await u.type(screen.getByLabelText('Rechercher un étudiant'), 'carine');
    expect(screen.queryByText('Brice Tchoua')).not.toBeInTheDocument();
    expect(screen.getByText('Carine Biyong')).toBeInTheDocument();
    await u.clear(screen.getByLabelText('Rechercher un étudiant'));
    await u.type(screen.getByLabelText('Rechercher un étudiant'), 'zzz');
    expect(screen.getByText(/Aucune demande ne correspond/)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Effacer le filtre' }));

    await u.click(screen.getByRole('radio', { name: 'Traitées' }));
    const history = await screen.findByRole('list', { name: 'Demandes traitées' });
    expect(within(history).getByText('Gisèle Owona')).toBeInTheDocument();
    expect(within(history).getByText(/Refusée par Paul Ngono le/)).toBeInTheDocument();
    expect(within(history).getByText('Motif : Réservé aux étudiants de 3e année.')).toBeInTheDocument();
    expect(within(history).getByText(/Acceptée par Paul Ngono le/)).toBeInTheDocument();
    await expectNoA11yViolations();
  });

  it('sets a course’s enrolment period (switch + dates, closing after opening)', async () => {
    const u = user();
    renderApp('/demandes?course=101', { as: 'prof.ngono' });
    const panel = await screen.findByRole('region', { name: 'Période d’inscription' });
    expect(within(panel).getByText(/Inscriptions ouvertes jusqu’au/)).toBeInTheDocument();
    await u.click(within(panel).getByRole('button', { name: 'Modifier la période' }));
    const dialog = await screen.findByRole('dialog', { name: 'Période d’inscription de Interaction Homme-Machine' });
    const opens = within(dialog).getByLabelText('Ouverture (facultatif)');
    const closes = within(dialog).getByLabelText('Fermeture (facultatif)');
    await u.clear(closes);
    await u.type(opens, '2027-02-10T08:00');
    await u.type(closes, '2027-02-01T18:00');
    await u.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(closes).toHaveAccessibleDescription(/La fermeture doit être après l’ouverture/);
    expect(registrationState.windows[101]!.opensAt).toBeNull();

    await u.clear(closes);
    await u.type(closes, '2027-02-28T18:00');
    await u.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(registrationState.windows[101]!.opensAt).toBe(new Date('2027-02-10T08:00').toISOString()));
    expect(registrationState.windows[101]!.closesAt).toBe(new Date('2027-02-28T18:00').toISOString());
    expect(await screen.findByText('Période d’inscription de Interaction Homme-Machine enregistrée.')).toBeInTheDocument();
    expect(await within(panel).findByText(/Ouvrent le/)).toBeInTheDocument();

    // Switch off: closed whatever the dates.
    await u.click(within(panel).getByRole('button', { name: 'Modifier la période' }));
    const again = await screen.findByRole('dialog', { name: /Période d’inscription de/ });
    await u.click(within(again).getByRole('switch', { name: /Accepter les demandes/ }));
    await u.click(within(again).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(registrationState.windows[101]!.open).toBe(false));
    expect(await within(panel).findByText('Inscriptions fermées')).toBeInTheDocument();
  });

  it('a teacher cannot change the period of a course he does not teach (403)', async () => {
    tokenStore.set('mock.u-ngono', false);
    const r = await call('PUT', '/enrolment-windows/109', 'mock.u-ngono', { open: false, opensAt: null, closesAt: null });
    expect(r.status).toBe(403);
    const mine = await call('PUT', '/enrolment-windows/101', 'mock.u-ngono', { open: true, opensAt: null, closesAt: null });
    expect(mine.status).toBe(200);
    expect(mine.body.status).toBe('OPEN');
  });

  it('the course tab shows the period and links to the Demandes page', async () => {
    const u = user();
    renderApp('/courses/c-ihm', { as: 'prof.ngono' });
    await u.click(await screen.findByRole('tab', { name: /Demandes d’inscription \(2\)/ }));
    const bar = await screen.findByRole('region', { name: 'Période d’inscription' });
    expect(await within(bar).findByText(/Inscriptions ouvertes jusqu’au/)).toBeInTheDocument();
    expect(within(bar).getByRole('link', { name: 'Voir toutes les demandes' })).toHaveAttribute('href', '/demandes?course=101');
    await u.click(within(bar).getByRole('button', { name: 'Modifier la période' }));
    expect(await screen.findByRole('dialog', { name: 'Période d’inscription de Interaction Homme-Machine' })).toBeInTheDocument();
  });

  it('dashboard "À faire" lists the pending requests per course, linking to the filtered page', async () => {
    renderApp('/', { as: 'prof.ngono' });
    const item = await screen.findByRole('link', { name: /2 demandes d’inscription — INF 341/ });
    expect(item).toHaveAttribute('href', '/demandes?course=101');
    expect(within(item).getByText('Examiner')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /1 demande d’inscription — INF 342/ })).toHaveAttribute('href', '/demandes?course=102');
  });
});

describe('Demandes page (admins)', () => {
  it('the SUPERADMIN sees every course, its requests and every period', async () => {
    asAdmin('/demandes');
    const list = await screen.findByRole('list', { name: 'Demandes en attente' });
    expect(within(list).getByText('Aïcha Mbarga')).toBeInTheDocument();
    expect(within(list).getByText('Brice Tchoua')).toBeInTheDocument();
    const overview = screen.getByRole('list', { name: 'Périodes d’inscription par cours' });
    expect(within(overview).getByText('Compilation')).toBeInTheDocument();
    expect(within(overview).getByText(/Fermées depuis le/)).toBeInTheDocument();
    expect(within(overview).getByText(/Ouvrent le/)).toBeInTheDocument();
    expect(within(overview).getByRole('button', { name: 'Modifier la période d’inscription de Droit du numérique' })).toBeInTheDocument();
    await expectNoA11yViolations();
  });

  it('an ADMIN may decide too (same rights as the existing review)', async () => {
    tokenStore.set('mock.u-kamga', false);
    const r = await call('POST', '/enrolment-requests/bulk', 'mock.u-kamga', { action: 'APPROVE', ids: [req('etu.mbarga').id, 'nope'] });
    expect(r.status).toBe(200);
    expect(r.body.succeeded).toBe(1);
    expect(r.body.results[1]).toMatchObject({ id: 'nope', ok: false, code: 'NOT_FOUND' });
  });

  it('students cannot open the page', async () => {
    renderApp('/demandes', { as: 'etu.mbarga' });
    expect(await screen.findByRole('heading', { level: 1, name: /Bonjour|Tableau de bord/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Demandes/ })).not.toBeInTheDocument();
  });
});

describe('Catalogue and enrolment periods (student)', () => {
  it('shows each course’s period; the request button is disabled outside it; the API refuses with ENROLMENT_CLOSED', async () => {
    renderApp('/courses/catalogue', { as: 'etu.mbarga' });
    const compilation = await screen.findByRole('article', { name: 'Compilation' });
    expect(within(compilation).getAllByText(/Fermées depuis le/).length).toBeGreaterThan(0);
    const again = within(compilation).getByRole('button', { name: /Refaire une demande pour Compilation/ });
    expect(again).toHaveAttribute('aria-disabled', 'true');
    const droit = screen.getByRole('article', { name: 'Droit du numérique' });
    expect(within(droit).getAllByText(/Ouvrent le/).length).toBeGreaterThan(0);
    expect(within(droit).getByRole('button', { name: /Demander l’inscription à Droit du numérique/ })).toHaveAttribute('aria-disabled', 'true');
    const ia = screen.getByRole('article', { name: 'Intelligence artificielle' });
    expect(within(ia).getByText('Inscriptions ouvertes')).toBeInTheDocument();
    expect(within(ia).getByRole('button', { name: 'Demander l’inscription à Intelligence artificielle' })).not.toHaveAttribute('aria-disabled');
    // Already pending in a course whose period is open: can still cancel.
    expect(screen.getByRole('button', { name: 'Annuler la demande pour Systèmes d’exploitation' })).not.toHaveAttribute('aria-disabled');
    await expectNoA11yViolations();

    tokenStore.set('mock.u-mbarga', false);
    const r = await call('POST', '/enrolment-requests', 'mock.u-mbarga', { moodleCourseId: 111 });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('ENROLMENT_CLOSED');
    expect(r.body.details).toEqual(['SCHEDULED']);
  });
});
