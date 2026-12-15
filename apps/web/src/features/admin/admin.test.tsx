import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { tokenStore } from '../../api/client.ts';
import { adminState, resetAdminState } from '../../mocks/data/admin.ts';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

// resetMocks() doesn't know the admin state yet: reset it here.
beforeEach(() => resetAdminState());

function asAdmin(path: string, who: 'u-admin' | 'u-kamga' = 'u-admin') {
  tokenStore.set(`mock.${who}`, false);
  return renderApp(path);
}

describe('Admin console', () => {
  it('overview: role tiles, server token status; nav entry visible; no a11y violations', async () => {
    asAdmin('/admin');
    expect(await screen.findByRole('heading', { level: 1, name: 'Administration' })).toBeInTheDocument();
    expect(await screen.findByText('Super-administrateurs')).toBeInTheDocument();
    expect(screen.getByText('Configuré')).toBeInTheDocument();
    // jsdom has no CSS: the icon rail and the full sidebar are both in the DOM.
    const navs = screen.getAllByRole('navigation', { name: 'Navigation principale' });
    for (const nav of navs) expect(within(nav).getByRole('link', { name: 'Administration' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: /Vue d’ensemble/ })).toHaveAttribute('aria-current', 'page');
    await expectNoA11yViolations();
  });

  it('SUPERADMIN changes a role (PATCH); demoting the last SUPERADMIN shows the server explanation', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/users');
    // jsdom (no CSS) renders both the phone cards and the table.
    const select = (await screen.findAllByRole('combobox', { name: 'Rôle de Brice Tchinda' }))[0]!;
    await u.selectOptions(select, 'TEACHER');
    await waitFor(() => expect(adminState.users.find((x) => x.username === 'etu.tchinda')!.role).toBe('TEACHER'));
    expect(await screen.findByText('Rôle mis à jour pour Brice Tchinda.')).toBeInTheDocument();
    // "Modifié" badge + reset to the detected role.
    await u.click((await screen.findAllByRole('button', { name: 'Rétablir le rôle détecté pour Brice Tchinda' }))[0]!);
    await waitFor(() => expect(adminState.users.find((x) => x.username === 'etu.tchinda')!.roleOverridden).toBe(false));

    // Demote the only SUPERADMIN → confirm → 409 with the server's message.
    await u.selectOptions(screen.getAllByRole('combobox', { name: 'Rôle de Hélène Owona' })[0]!, 'ADMIN');
    const dialog = await screen.findByRole('alertdialog', { name: /Changer le rôle de Hélène Owona/ });
    expect(dialog).toHaveTextContent('ne sera plus super-administrateur');
    await u.click(within(dialog).getByRole('button', { name: 'Changer le rôle' }));
    const alert = await screen.findByText(/Il doit toujours rester au moins un Superadmin/);
    expect(alert.closest('[role="alert"]')).toHaveTextContent('Cette action n’est plus possible');
    expect(adminState.users.find((x) => x.username === 'admin')!.role).toBe('SUPERADMIN');
    await expectNoA11yViolations();
  });

  it('SUPERADMIN creates a Moodle account: validation, then a warning when enrolment fails', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/users');
    await u.click(await screen.findByRole('button', { name: 'Créer un compte Moodle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Créer un compte Moodle' });
    await u.click(within(dialog).getByRole('button', { name: 'Créer le compte' }));
    expect(within(dialog).getByLabelText('Nom d’utilisateur')).toHaveAccessibleDescription(/Ce champ est obligatoire/);
    await u.type(within(dialog).getByLabelText('Prénom'), 'Nadège');
    await u.type(within(dialog).getByLabelText('Nom'), 'Bella');
    await u.type(within(dialog).getByLabelText('Nom d’utilisateur'), 'prof.bella');
    await u.type(within(dialog).getByLabelText('Adresse e-mail'), 'nadege.bella@example.cm');
    await u.type(within(dialog).getByLabelText('Mot de passe initial', { selector: 'input' }), 'faible');
    await u.selectOptions(within(dialog).getByLabelText('Rôle dans l’application'), 'TEACHER');
    await u.click(await within(dialog).findByRole('checkbox', { name: /Archives 2025/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Créer le compte' }));
    expect(within(dialog).getByLabelText('Mot de passe initial', { selector: 'input' })).toHaveAccessibleDescription(/au moins 8 caractères/);
    const pw = within(dialog).getByLabelText('Mot de passe initial', { selector: 'input' });
    await u.clear(pw);
    await u.type(pw, 'Bella_2026!');
    await u.click(within(dialog).getByRole('button', { name: 'Créer le compte' }));
    expect(await screen.findByText(/Inscription impossible au cours ARCH 2025/)).toBeInTheDocument();
    expect(adminState.users.some((x) => x.username === 'prof.bella')).toBe(true);
  });

  it('ADMIN reads everything but SUPERADMIN-only actions are disabled with an explanation', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/users', 'u-kamga');
    expect((await screen.findAllByText('Brice Tchinda')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('combobox', { name: /Rôle de/ })).toBeNull();
    const create = screen.getByRole('button', { name: 'Créer un compte Moodle' });
    expect(create).toHaveAttribute('aria-disabled', 'true');
    expect(create).toHaveAccessibleDescription('Réservé aux super-administrateurs');
    await u.click(create);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('config: publish an announcement → banner appears; "Retirer l’annonce" clears it', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/config');
    const area = await screen.findByLabelText('Message affiché à tous les utilisateurs');
    await expectNoA11yViolations();
    await u.type(area, 'Maintenance de Moodle samedi de 8 h à 12 h.');
    await u.click(screen.getByRole('button', { name: 'Publier l’annonce' }));
    const banner = await screen.findByTestId('announcement');
    expect(banner).toHaveTextContent('Maintenance de Moodle samedi de 8 h à 12 h.');
    expect(adminState.config.announcement).toBe('Maintenance de Moodle samedi de 8 h à 12 h.');
    await u.click(screen.getByRole('button', { name: 'Retirer l’annonce' }));
    await waitFor(() => expect(screen.queryByTestId('announcement')).toBeNull());
    expect(adminState.config.announcement).toBeNull();
    // Moodle's URL is never shown.
    expect(document.body.textContent).not.toMatch(/https?:\/\/|localhost/);
  });

  it('announcement banner shows on the login page and can be dismissed', async () => {
    adminState.config.announcement = 'Plateforme indisponible dimanche matin.';
    const u = userEvent.setup();
    renderApp('/login');
    const banner = await screen.findByTestId('announcement');
    expect(banner).toHaveTextContent('Plateforme indisponible dimanche matin.');
    await u.click(within(banner).getByRole('button', { name: 'Masquer l’annonce' }));
    expect(screen.queryByTestId('announcement')).toBeNull();
    expect(sessionStorage.getItem('mc:announcement-dismissed')).toBe('Plateforme indisponible dimanche matin.');
  });

  it('STUDENT: no admin nav entry, /admin shows the 403 page', async () => {
    renderApp('/admin', { as: 'etu.mbarga' });
    expect(await screen.findByText('Accès réservé aux administrateurs')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Retour au tableau de bord' })).toBeInTheDocument();
    for (const nav of screen.getAllByRole('navigation', { name: 'Navigation principale' })) {
      expect(within(nav).queryByRole('link', { name: /Administration/ })).toBeNull();
    }
    await expectNoA11yViolations();
  });

  it('desktop: "Disponible sur la version web", no admin API call', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    asAdmin('/admin');
    expect(await screen.findByText('Disponible sur la version web')).toBeInTheDocument();
    expect(screen.queryByText('Super-administrateurs')).toBeNull();
  });

  it('devices: SUPERADMIN revokes after confirmation; audit lists French labels', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/devices');
    const before = adminState.devices.length;
    await u.click(await screen.findByRole('button', { name: /Révoquer l’appareil Bibliothèque — poste 7/ }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Révoquer cet appareil ?' });
    await u.click(within(dialog).getByRole('button', { name: 'Révoquer' }));
    await waitFor(() => expect(adminState.devices.length).toBe(before - 1));
    await u.click(screen.getByRole('link', { name: /Journal/ }));
    expect(await screen.findAllByText('Appareil révoqué')).not.toHaveLength(0);
    expect(screen.getAllByText('Connexion').length).toBeGreaterThan(0);
  });
});

describe('Admin courses: create a course and assign its teachers', () => {
  it('SUPERADMIN creates a course with a teacher picked from a search; the list shows the teacher', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/courses');
    await u.click(await screen.findByRole('button', { name: 'Créer un cours' }));
    const dialog = await screen.findByRole('dialog', { name: 'Créer un cours' });
    await u.click(within(dialog).getByRole('button', { name: 'Créer le cours' }));
    expect(within(dialog).getByLabelText('Nom du cours')).toHaveAccessibleDescription(/Ce champ est obligatoire/);

    await u.type(within(dialog).getByLabelText('Nom du cours'), 'Systèmes d’exploitation');
    // Short name suggested from the name (accents dropped, small words skipped).
    expect(within(dialog).getByLabelText('Nom abrégé')).toHaveValue(`SE ${new Date().getFullYear()}`);
    await waitFor(() => expect(within(dialog).getByLabelText('Catégorie')).toHaveValue('2'));

    const search = within(dialog).getByLabelText('Rechercher un enseignant');
    await u.type(search, 'n');
    expect(within(dialog).getByText('Tapez au moins 2 lettres.')).toBeInTheDocument();
    await u.type(search, 'koulou{Enter}');
    await u.click(await within(dialog).findByRole('button', { name: 'Ajouter Hélène Nkoulou' }));
    expect(within(within(dialog).getByRole('list', { name: 'Enseignants choisis' })).getByText('Hélène Nkoulou')).toBeInTheDocument();
    // Enter in the search didn't submit the form.
    expect(adminState.courses.some((c) => c.fullname === 'Systèmes d’exploitation')).toBe(false);

    await u.click(within(dialog).getByRole('button', { name: 'Créer le cours' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const created = adminState.courses.find((c) => c.fullname === 'Systèmes d’exploitation')!;
    expect(adminState.members[created.moodleId]!.map((m) => [m.name, m.role])).toEqual([['Hélène Nkoulou', 'TEACHER']]);
    const row = (await screen.findByRole('rowheader', { name: 'Systèmes d’exploitation' })).closest('tr')!;
    expect(row).toHaveTextContent('Hélène Nkoulou');
    await expectNoA11yViolations();
  });

  it('a short name already used is refused with the server explanation', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/courses');
    await u.click(await screen.findByRole('button', { name: 'Créer un cours' }));
    const dialog = await screen.findByRole('dialog', { name: 'Créer un cours' });
    await u.type(within(dialog).getByLabelText('Nom du cours'), 'IHM bis');
    const short = within(dialog).getByLabelText('Nom abrégé');
    await u.clear(short);
    await u.type(short, 'INF 341');
    await u.click(within(dialog).getByRole('button', { name: 'Créer le cours' }));
    expect(await within(dialog).findByText(/déjà utilisé par un autre cours/)).toBeInTheDocument();
  });

  it('"Gérer": add a student, remove a teacher after confirmation', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/courses');
    await u.click(await screen.findByRole('button', { name: 'Gérer Anglais technique' }));
    const sheet = await screen.findByRole('dialog', { name: 'Anglais technique' });
    expect(await within(sheet).findByText('Aucun enseignant pour l’instant.')).toBeInTheDocument();

    // Add as teacher (default), then as student.
    await u.type(within(sheet).getByLabelText('Rechercher un enseignant'), 'Manga');
    await u.click(await within(sheet).findByRole('button', { name: 'Ajouter Sylvie Manga' }));
    await waitFor(() => expect(adminState.members[106]!.some((m) => m.name === 'Sylvie Manga' && m.role === 'TEACHER')).toBe(true));
    expect(await within(within(sheet).getByRole('region', { name: 'Enseignants' })).findByText('Sylvie Manga')).toBeInTheDocument();

    await u.click(within(sheet).getByRole('radio', { name: 'Étudiant' }));
    const search = within(sheet).getByLabelText('Rechercher un étudiant');
    await u.clear(search);
    await u.type(search, 'Fouda');
    await u.click(await within(sheet).findByRole('button', { name: 'Ajouter Inès Fouda' }));
    await waitFor(() => expect(adminState.members[106]!.some((m) => m.name === 'Inès Fouda' && m.role === 'STUDENT')).toBe(true));
    // Already in the course: shown as added, no button.
    expect(await within(sheet).findByText('Ajouté')).toBeInTheDocument();

    await u.click(within(sheet).getByRole('button', { name: 'Retirer Sylvie Manga du cours' }));
    const confirm = await screen.findByRole('alertdialog', { name: /^Retirer du cours\s\?$/ });
    await u.click(within(confirm).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => expect(adminState.members[106]!.some((m) => m.name === 'Sylvie Manga')).toBe(false));
    await expectNoA11yViolations();
  });

  it('ADMIN sees members read-only; creating a course is SUPERADMIN-only', async () => {
    const u = userEvent.setup();
    asAdmin('/admin/courses', 'u-kamga');
    const create = await screen.findByRole('button', { name: 'Créer un cours' });
    expect(create).toHaveAttribute('aria-disabled', 'true');
    expect(create).toHaveAccessibleDescription('Réservé aux super-administrateurs');
    await u.click(screen.getByRole('button', { name: 'Membres de Génie Logiciel' }));
    const sheet = await screen.findByRole('dialog', { name: 'Génie Logiciel' });
    expect(await within(sheet).findByText('Sylvie Manga')).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: /Retirer/ })).toBeNull();
    expect(within(sheet).queryByLabelText(/Rechercher/)).toBeNull();
  });
});
