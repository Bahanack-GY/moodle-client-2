/**
 * Self-registration (ADR-013): student sign-up, catalogue + enrolment
 * requests, teacher review, teacher applications (KYC) and the SUPERADMIN
 * decision — all against the MSW mocks (state reset between tests).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { tokenStore } from '../../api/client.ts';
import { db } from '../../mocks/db.ts';
import { adminState } from '../../mocks/data/admin.ts';
import { makePdf, registrationState } from '../../mocks/data/registration.ts';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

const user = () => userEvent.setup();

afterEach(() => vi.unstubAllGlobals());

async function fill(label: string | RegExp, value: string) {
  const el = screen.getByLabelText(label);
  await user().clear(el);
  await user().type(el, value);
}

describe('Sign-up entry points', () => {
  it('login page links to the account choice, which offers both profiles (axe)', async () => {
    const u = user();
    renderApp('/login');
    await u.click(await screen.findByRole('link', { name: 'Créer un compte' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Créer un compte' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Je suis étudiant/ })).toHaveAttribute('href', '/register/student');
    expect(screen.getByRole('link', { name: /Je suis enseignant/ })).toHaveAttribute('href', '/register/teacher');
    await expectNoA11yViolations();
  });

  it('hides the link when both forms are closed by the SUPERADMIN', async () => {
    adminState.config.studentSignupOpen = false;
    adminState.config.teacherApplicationsOpen = false;
    renderApp('/login');
    await screen.findByRole('heading', { level: 1, name: 'Bienvenue' });
    // Wait for the public config to arrive before asserting the absence.
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Créer un compte' })).not.toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('link', { name: 'Créer un compte' })).not.toBeInTheDocument();
  });
});

describe('Student sign-up', () => {
  it('validates, reports a taken username on the field, then creates the account and opens the catalogue', async () => {
    const u = user();
    renderApp('/register/student');
    await screen.findByRole('heading', { level: 1, name: 'Compte étudiant' });
    await u.click(screen.getByRole('button', { name: 'Créer mon compte' }));
    const first = screen.getByLabelText('Prénom');
    expect(first).toHaveAttribute('aria-invalid', 'true');
    expect(first).toHaveAccessibleDescription(/Ce champ est obligatoire/);
    expect(first).toHaveFocus();

    await fill('Prénom', 'Nadia');
    await fill('Nom', 'Essono');
    await fill('Adresse e-mail', 'nadia.essono@example.cm');
    await fill('Nom d’utilisateur', 'etu.mbarga');
    await fill('Mot de passe', 'faible');
    await fill('Confirmer le mot de passe', 'faible');
    await u.click(screen.getByRole('button', { name: 'Créer mon compte' }));
    expect(screen.getByLabelText('Mot de passe')).toHaveAccessibleDescription(/au moins 8 caractères, dont une majuscule/);

    await fill('Mot de passe', 'Essono_2026!');
    await fill('Confirmer le mot de passe', 'Essono_2026!');
    await u.click(screen.getByRole('button', { name: 'Créer mon compte' }));
    await waitFor(() => expect(screen.getByLabelText('Nom d’utilisateur')).toHaveAccessibleDescription(/déjà utilisé/));
    expect(screen.getByLabelText('Nom d’utilisateur')).toHaveFocus();

    await fill('Nom d’utilisateur', 'etu.essono');
    await u.click(screen.getByRole('button', { name: 'Créer mon compte' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Catalogue des cours' })).toBeInTheDocument();
    expect(db.users.some((x) => x.username === 'etu.essono')).toBe(true);
    // A brand-new student sees every visible course, including the seeded ones.
    expect(await screen.findByRole('button', { name: 'Demander l’inscription à Interaction Homme-Machine' })).toBeInTheDocument();
  });
});

describe('Catalogue and enrolment requests (student)', () => {
  it('lists the courses the student is not in, sends a request with a message, then cancels it (axe)', async () => {
    const u = user();
    renderApp('/courses/catalogue', { as: 'etu.mbarga' });
    await screen.findByRole('heading', { level: 1, name: 'Catalogue des cours' });
    // Courses Aïcha already follows are not offered.
    expect(await screen.findByText('Intelligence artificielle')).toBeInTheDocument();
    expect(screen.queryByText('Génie Logiciel')).not.toBeInTheDocument();
    // Existing states: pending (INF 346) and refused with a reason (INF 347).
    expect(screen.getByRole('button', { name: 'Annuler la demande pour Systèmes d’exploitation' })).toBeInTheDocument();
    expect(screen.getByText(/Prérequis INF 343 non validé/)).toBeInTheDocument();
    await expectNoA11yViolations();

    await u.click(screen.getByRole('button', { name: 'Demander l’inscription à Intelligence artificielle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rejoindre Intelligence artificielle' });
    await u.type(within(dialog).getByLabelText('Message à l’enseignant (facultatif)'), 'GI 3e année');
    await u.click(within(dialog).getByRole('button', { name: 'Envoyer la demande' }));
    await waitFor(() =>
      expect(registrationState.requests.find((r) => r.moodleCourseId === 108 && r.requesterUserId === 'u-mbarga')?.message).toBe('GI 3e année'),
    );
    const cancel = await screen.findByRole('button', { name: 'Annuler la demande pour Intelligence artificielle' });
    await u.click(cancel);
    const confirm = await screen.findByRole('alertdialog', { name: /Annuler votre demande pour Intelligence artificielle/ });
    await u.click(within(confirm).getByRole('button', { name: 'Annuler la demande' }));
    await waitFor(() =>
      expect(registrationState.requests.find((r) => r.moodleCourseId === 108 && r.requesterUserId === 'u-mbarga')?.status).toBe('CANCELLED'),
    );
  });

  it('"Mes demandes" shows statuses; a recent refusal is in the notifications', async () => {
    const u = user();
    renderApp('/courses/catalogue', { as: 'etu.mbarga' });
    await u.click(await screen.findByRole('tab', { name: /Mes demandes/ }));
    expect(await screen.findAllByText('Refusée')).not.toHaveLength(0);
    expect(screen.getAllByText('En attente').length).toBeGreaterThan(0);
    await u.click(screen.getAllByRole('button', { name: /notification/i })[0]!);
    expect(await screen.findByText('Inscription refusée')).toBeInTheDocument();
  });
});

describe('Teacher review', () => {
  it('course page shows the pending requests; accept enrols, refuse records the reason (axe)', async () => {
    const u = user();
    renderApp('/courses/c-ihm', { as: 'prof.ngono' });
    const tab = await screen.findByRole('tab', { name: /Demandes d’inscription \(2\)/ });
    await u.click(tab);
    expect(await screen.findByText('Je redouble l’UE et souhaite suivre les TP de cette année.')).toBeInTheDocument();
    await expectNoA11yViolations();

    await u.click(screen.getByRole('button', { name: 'Accepter Brice Tchoua' }));
    await waitFor(() => expect(registrationState.enrolled[101]).toContain(61));

    await u.click(await screen.findByRole('button', { name: 'Refuser Carine Biyong' }));
    const dialog = await screen.findByRole('dialog', { name: /Refuser la demande de Carine Biyong/ });
    await u.type(within(dialog).getByLabelText('Motif (facultatif)'), 'Cours complet');
    await u.click(within(dialog).getByRole('button', { name: 'Refuser la demande' }));
    await waitFor(() => {
      const r = registrationState.requests.find((x) => x.requester.username === 'etu.biyong')!;
      expect(r.status).toBe('REJECTED');
      expect(r.reason).toBe('Cours complet');
    });
    expect(await screen.findByText('Aucune demande en attente pour ce cours.')).toBeInTheDocument();
  });

  it('a student cannot review requests (API answers 403)', async () => {
    tokenStore.set('mock.u-mbarga', false);
    const res = await fetch('http://localhost/api/v1/enrolment-requests/review', { headers: { Authorization: 'Bearer mock.u-mbarga' } });
    expect(res.status).toBe(403);
  });
});

describe('Teacher application (KYC)', () => {
  it('requires both documents, rejects other formats, then sends the application', { timeout: 30000 }, async () => {
    // Node's fetch cannot serialise jsdom's FormData/File: use Node's own classes here.
    const NodeFormData = (await new Response('a=1', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }).formData()).constructor;
    const { File: NodeFile } = await import('node:buffer');
    vi.stubGlobal('FormData', NodeFormData);
    vi.stubGlobal('File', NodeFile);
    const file = (parts: BlobPart[], name: string, type: string) => new NodeFile(parts as never, name, { type }) as unknown as File;
    const u = user();
    const { container } = renderApp('/register/teacher');
    await screen.findByRole('heading', { level: 1, name: 'Candidature enseignant' });
    await fill('Prénom', 'Odile');
    await fill('Nom', 'Ndzana');
    await fill('Adresse e-mail', 'odile.ndzana@example.cm');
    await fill('Téléphone', '+237 6 70 00 00 01');
    await fill('Nom d’utilisateur', 'ens.ndzana');
    await fill('Mot de passe', 'Ndzana_2026!');
    await fill('Confirmer le mot de passe', 'Ndzana_2026!');
    await fill('Établissement ou département', 'ENSPY — Génie industriel');
    await fill('Matières enseignées', 'Logistique');
    await u.click(screen.getByRole('button', { name: 'Envoyer ma candidature' }));
    const identityBtn = screen.getByRole('button', { name: /Choisir un fichier — Pièce d’identité/ });
    expect(identityBtn).toHaveAttribute('aria-invalid', 'true');
    expect(identityBtn).toHaveAccessibleDescription(/Ajoutez ce document/);

    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    expect(inputs).toHaveLength(3);
    fireEvent.change(inputs[0]!, { target: { files: [file(['x'], 'cni.docx', 'application/msword')] } });
    expect(await screen.findByText(/Format non accepté/)).toBeInTheDocument();
    fireEvent.change(inputs[0]!, { target: { files: [file([makePdf(['CNI'])], 'cni.pdf', 'application/pdf')] } });
    fireEvent.change(inputs[1]!, { target: { files: [file([makePdf(['Diplome'])], 'diplome.pdf', 'application/pdf')] } });
    expect(await screen.findByText('cni.pdf')).toBeInTheDocument();
    await expectNoA11yViolations();

    await u.click(screen.getByRole('button', { name: 'Envoyer ma candidature' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Demande envoyée' })).toBeInTheDocument();
    expect(screen.getByText(/ens\.ndzana/)).toBeInTheDocument();
    const app = registrationState.applications.find((a) => a.username === 'ens.ndzana')!;
    expect(app.status).toBe('PENDING');
    expect(app.documents.map((d) => d.kind).sort()).toEqual(['credential', 'identity']);
  });

  it('login explains a pending application and shows the refusal reason', async () => {
    const u = user();
    renderApp('/login');
    await screen.findByRole('heading', { level: 1, name: 'Bienvenue' });
    await u.type(screen.getByLabelText('Nom d’utilisateur'), 'ens.atangana');
    await u.type(screen.getByLabelText('Mot de passe'), 'Atangana_2026!');
    await u.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText(/en cours d’examen/)).toBeInTheDocument();

    await u.clear(screen.getByLabelText('Nom d’utilisateur'));
    await u.type(screen.getByLabelText('Nom d’utilisateur'), 'ens.mvondo');
    await u.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText(/Diplôme illisible/)).toBeInTheDocument();
  });
});

describe('SUPERADMIN: teacher applications', () => {
  function asAdmin(path: string, who: 'u-admin' | 'u-kamga' = 'u-admin') {
    tokenStore.set(`mock.${who}`, false);
    return renderApp(path);
  }

  it('overview tile + nav badge; reviews the documents and approves with a course (axe)', async () => {
    const u = user();
    asAdmin('/admin');
    expect(await screen.findByText('En attente de vérification')).toBeInTheDocument();
    await u.click(screen.getByRole('link', { name: 'Examiner les candidatures' }));
    await screen.findByRole('heading', { level: 1, name: 'Administration' });
    await u.click((await screen.findAllByRole('link', { name: 'Examiner la demande de Rose Atangana' }))[0]!);
    expect(await screen.findByRole('heading', { name: 'Demande de Rose Atangana' })).toBeInTheDocument();
    expect(screen.getByText(/cni-atangana\.png/)).toBeInTheDocument();
    expect(screen.getByText(/doctorat-atangana\.pdf/)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Afficher cni-atangana.png' }));
    await expectNoA11yViolations();

    await u.click(screen.getByRole('button', { name: 'Approuver' }));
    const dialog = await screen.findByRole('dialog', { name: /Approuver la candidature de Rose Atangana/ });
    await u.click(await within(dialog).findByRole('checkbox', { name: /Anglais technique/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Approuver et créer le compte' }));
    await waitFor(() => expect(registrationState.applications.find((a) => a.username === 'ens.atangana')!.status).toBe('APPROVED'));
    const app = registrationState.applications.find((a) => a.username === 'ens.atangana')!;
    // Documents and password are wiped after the decision.
    expect(app.documents).toHaveLength(0);
    expect(app.password).toBeNull();
    expect(db.users.find((x) => x.username === 'ens.atangana')?.role).toBe('TEACHER');
    expect(adminState.members[106]!.some((m) => m.name === 'Rose Atangana' && m.role === 'TEACHER')).toBe(true);
    expect(await screen.findByText('Documents supprimés après la décision.')).toBeInTheDocument();
  });

  it('refusal needs a reason', async () => {
    const u = user();
    const id = registrationState.applications.find((a) => a.username === 'ens.bella')!.id;
    asAdmin(`/admin/teacher-applications?id=${id}`);
    await u.click(await screen.findByRole('button', { name: 'Refuser' }));
    const dialog = await screen.findByRole('dialog', { name: /Refuser la candidature de Serge Bella/ });
    await u.click(within(dialog).getByRole('button', { name: 'Refuser la candidature' }));
    expect(within(dialog).getByLabelText('Motif du refus')).toHaveAccessibleDescription(/3 caractères minimum/);
    await u.type(within(dialog).getByLabelText('Motif du refus'), 'Pièce d’identité expirée');
    await u.click(within(dialog).getByRole('button', { name: 'Refuser la candidature' }));
    await waitFor(() => expect(registrationState.applications.find((a) => a.id === id)!.reason).toBe('Pièce d’identité expirée'));
  });

  it('an ADMIN sees neither the section nor the documents', async () => {
    asAdmin('/admin', 'u-kamga');
    await screen.findByRole('heading', { level: 1, name: 'Administration' });
    await screen.findAllByRole('link', { name: /Vue d’ensemble/ });
    expect(screen.queryByRole('link', { name: /Candidatures/ })).not.toBeInTheDocument();
    expect(screen.queryByText('En attente de vérification')).not.toBeInTheDocument();
    const app = registrationState.applications[0]!;
    const res = await fetch(`http://localhost/api/v1/admin/teacher-applications/${app.id}/documents/${app.documents[0]!.id}`, {
      headers: { Authorization: 'Bearer mock.u-kamga' },
    });
    expect(res.status).toBe(403);
  });

  it('configuration switches close the forms', async () => {
    const u = user();
    asAdmin('/admin/config');
    const sw = await screen.findByRole('switch', { name: /Inscription des étudiants ouverte/ });
    expect(sw).toBeChecked();
    await u.click(sw);
    await waitFor(() => expect(adminState.config.studentSignupOpen).toBe(false));
    const res = await fetch('http://localhost/api/v1/registration/students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firstname: 'A', lastname: 'B', email: 'a@b.cm', username: 'etu.closed', password: 'Closed_2026!' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('REGISTRATION_CLOSED');
  });
});
