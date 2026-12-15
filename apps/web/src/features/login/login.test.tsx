import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiErrorCode } from '@mc/types';
import i18n from '../../i18n/index.ts';
import { ApiError } from '../../api/client.ts';
import { errorMessage } from '../../api/errors.ts';
import { loginError } from '../../auth/login-errors.ts';
import { tokenStore } from '../../api/client.ts';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

const user = () => userEvent.setup();

async function openLogin() {
  const r = renderApp('/login');
  await screen.findByRole('heading', { level: 1, name: 'Bienvenue' });
  return r;
}

describe('Login form (web)', () => {
  it('has no server anywhere, no gradients, accessible fields, and passes axe', async () => {
    await openLogin();
    const page = document.body.textContent ?? '';
    expect(page).not.toMatch(/Serveur|ENSPY Moodle|localhost|https?:\/\/|connecté à/i);
    expect(screen.getByLabelText('Nom d’utilisateur')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Mot de passe')).toHaveAttribute('type', 'password');
    // Decision 4: "Rester connecté" unchecked by default.
    expect(screen.getByRole('checkbox', { name: 'Rester connecté sur cet appareil' })).not.toBeChecked();
    // Decorative illustration has an empty alt.
    expect(document.querySelector('img[src*="login-hero"]')).toHaveAttribute('alt', '');
    await expectNoA11yViolations();
  });

  it('validates empty fields, links the messages, focuses the first invalid field', async () => {
    await openLogin();
    await user().click(screen.getByRole('button', { name: 'Se connecter' }));
    const username = screen.getByLabelText('Nom d’utilisateur');
    expect(username).toHaveAttribute('aria-invalid', 'true');
    expect(username).toHaveAccessibleDescription('Saisissez votre nom d’utilisateur.');
    expect(screen.getByLabelText('Mot de passe')).toHaveAccessibleDescription('Saisissez votre mot de passe.');
    expect(username).toHaveFocus();
  });

  it('show/hide password toggle is a pressed-state button', async () => {
    await openLogin();
    const toggle = screen.getByRole('button', { name: 'Afficher le mot de passe' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user().click(toggle);
    expect(screen.getByLabelText('Mot de passe')).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Masquer le mot de passe' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('wrong credentials: alert with the message, password cleared + focused, username kept', async () => {
    await openLogin();
    const u = user();
    await u.type(screen.getByLabelText('Nom d’utilisateur'), 'etu.mbarga');
    await u.type(screen.getByLabelText('Mot de passe'), 'wrong');
    await u.click(screen.getByRole('button', { name: 'Se connecter' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Nom d’utilisateur ou mot de passe incorrect. Vérifiez vos identifiants et réessayez.');
    expect(screen.getByLabelText('Nom d’utilisateur')).toHaveValue('etu.mbarga');
    expect(screen.getByLabelText('Mot de passe')).toHaveValue('');
    await waitFor(() => expect(screen.getByLabelText('Mot de passe')).toHaveFocus());
  });

  it('Moodle unreachable is not the user’s fault: message + "Réessayer"', async () => {
    await openLogin();
    const u = user();
    await u.type(screen.getByLabelText('Nom d’utilisateur'), 'moodle.down');
    await u.type(screen.getByLabelText('Mot de passe'), 'x');
    await u.click(screen.getByRole('button', { name: 'Se connecter' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Impossible de joindre Moodle pour le moment. Vérifiez votre connexion Internet, puis réessayez.');
    expect(within(alert).getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
    expect(screen.getByLabelText('Mot de passe')).toHaveValue('x'); // not a credentials problem
  });

  it.each([
    ['suspendu', 'Ce compte est suspendu. Contactez l’administration de la plateforme.'],
    ['nouveau.mdp', 'Vous devez changer votre mot de passe sur Moodle avant de vous connecter ici.'],
    ['bloque', 'Trop de tentatives de connexion. Patientez quelques minutes avant de réessayer.'],
  ])('Moodle error for "%s" → %s', async (username, message) => {
    await openLogin();
    const u = user();
    await u.type(screen.getByLabelText('Nom d’utilisateur'), username);
    await u.type(screen.getByLabelText('Mot de passe'), 'x');
    await u.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('successful login lands on the dashboard; the session is not remembered by default', async () => {
    const { router } = await openLogin();
    const u = user();
    await u.type(screen.getByLabelText('Nom d’utilisateur'), 'etu.mbarga');
    await u.type(screen.getByLabelText('Mot de passe'), 'secret{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: /Aïcha/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    expect(sessionStorage.getItem('mc:token')).toBe('mock.u-mbarga');
    expect(localStorage.getItem('mc:token')).toBeNull();
    expect(tokenStore.get()).toBe('mock.u-mbarga');
  });
});

describe('Error codes → messages', () => {
  it('every ApiErrorCode has its own non-generic message in fr and en, without URLs', async () => {
    for (const lng of ['fr', 'en'] as const) {
      await i18n.changeLanguage(lng);
      const t = i18n.t.bind(i18n);
      const generic = t('errors.code.UNKNOWN');
      for (const code of Object.values(ApiErrorCode)) {
        const msg = errorMessage(t, new ApiError(400, code, 'server text http://moodle.example'));
        expect(msg, `${lng}:${code}`).not.toBe(generic);
        expect(msg).not.toMatch(/https?:|moodle\.example|server text/);
        expect(msg.length).toBeGreaterThan(10);
      }
      expect(errorMessage(t, new ApiError(500, 'SOMETHING_NEW', 'x'))).toContain('SOMETHING_NEW');
      expect(errorMessage(t, new ApiError(0, 'NETWORK', 'x'))).toBe(t('errors.code.NETWORK'));
    }
  });

  it('login mapping: unreachable with a local profile offers to continue offline', () => {
    const t = i18n.t.bind(i18n);
    const v = loginError(t, new ApiError(503, ApiErrorCode.MOODLE_UNREACHABLE, ''), { hasLocalProfiles: true, localLogin: false, online: true });
    expect(v.offerOffline).toBe(true);
    expect(v.retryable).toBe(true);
    expect(v.message).toMatch(/continuer hors ligne/);
    const off = loginError(t, new ApiError(0, 'NETWORK', ''), { hasLocalProfiles: false, localLogin: false, online: false });
    expect(off.message).toMatch(/La première connexion nécessite Internet/);
    const local = loginError(t, new ApiError(401, ApiErrorCode.INVALID_CREDENTIALS, ''), { hasLocalProfiles: true, localLogin: true, online: false });
    expect(local.message).toBe('Mot de passe incorrect pour ce profil.');
    expect(local.credentials).toBe(true);
  });
});

describe('Desktop: profile picker + offline login', () => {
  it('lists local profiles, arrow keys move, selecting asks only the password', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    renderApp('/login');
    expect(await screen.findByRole('heading', { level: 1, name: 'Qui utilise cet appareil ?' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Profils enregistrés sur cet appareil' });
    const first = within(list).getByRole('button', { name: /Continuer en tant que Aïcha Mbarga/ });
    expect(first).toHaveAccessibleName(/3 éléments en attente de synchronisation/);
    await waitFor(() => expect(first).toHaveFocus());
    const u = user();
    await u.keyboard('{ArrowDown}');
    expect(within(list).getByRole('button', { name: /Continuer en tant que Paul Ngono/ })).toHaveFocus();
    await u.keyboard('{ArrowUp}{Enter}');
    expect(await screen.findByText('Aïcha Mbarga')).toBeInTheDocument();
    expect(screen.queryByLabelText('Nom d’utilisateur')).toBeNull();
    await waitFor(() => expect(screen.getByLabelText('Mot de passe')).toHaveFocus());
    await expectNoA11yViolations();

    await u.type(screen.getByLabelText('Mot de passe'), 'wrong{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Mot de passe incorrect pour ce profil.');
    await u.type(screen.getByLabelText('Mot de passe'), 'secret{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: /Aïcha/ })).toBeInTheDocument();
    expect(sessionStorage.getItem('mc:profile')).toBe('p-mbarga');
  });

  it('"Utiliser un autre compte" opens the add-account form', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    renderApp('/login');
    await user().click(await screen.findByRole('button', { name: 'Utiliser un autre compte' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Ajouter un compte' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuer hors ligne' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ajouter et se connecter' })).toBeInTheDocument();
  });
});
