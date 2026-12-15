/**
 * S11: Moodle rejected the stored token. Any request answered
 * MOODLE_REAUTH_REQUIRED opens the "Reconnexion requise" dialog; the user
 * stays on their page and nothing local is lost.
 */
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../test/utils.tsx';

describe('S11 reconnect', () => {
  it('reauth state: pill, banner, then a MOODLE_REAUTH_REQUIRED response opens the dialog in place', async () => {
    const u = userEvent.setup();
    const { router } = renderApp('/courses', { as: 'etu.fotso' }); // token expired in the seed
    const pills = await screen.findAllByRole('button', { name: /État de synchronisation.*Reconnexion requise/ });
    expect(pills.length).toBeGreaterThan(0);
    expect(await screen.findByText(/votre session Moodle a expiré/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByRole('alert').some((a) => a.textContent === 'Reconnexion requise pour reprendre la synchronisation.')).toBe(true),
    );

    // Open the dialog from the banner.
    const banner = screen.getByText(/votre session Moodle a expiré/).closest('div')!;
    await u.click(within(banner).getByRole('button', { name: 'Se reconnecter' }));
    const dialog = await screen.findByRole('dialog', { name: /Reconnexion requise/ });
    expect(dialog).toHaveTextContent('Junior Fotso');
    expect(dialog).toHaveTextContent('etu.fotso'); // username read-only, no server shown
    expect(dialog.textContent).not.toMatch(/https?:|localhost|Serveur/);
    const pw = within(dialog).getByLabelText('Mot de passe');
    await waitFor(() => expect(pw).toHaveFocus());
    await expectNoA11yViolations(dialog);

    // Empty → field error. Wrong → form error, password cleared.
    await u.click(within(dialog).getByRole('button', { name: 'Se reconnecter' }));
    expect(pw).toHaveAccessibleDescription('Saisissez votre mot de passe.');
    await u.type(pw, 'wrong{Enter}');
    expect(await within(dialog).findByText(/Nom d’utilisateur ou mot de passe incorrect/)).toBeInTheDocument();
    expect(pw).toHaveValue('');

    // Correct password → dialog closes, still on the same page, state recovers.
    await u.type(pw, 'secret{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.pathname).toBe('/courses');
    await waitFor(() =>
      expect(screen.queryAllByRole('button', { name: /État de synchronisation.*Reconnexion requise/ })).toHaveLength(0),
    );
    expect(screen.queryByText(/votre session Moodle a expiré/)).toBeNull();
  });

  it('a 401 MOODLE_REAUTH_REQUIRED from any request opens the dialog automatically (web "Synchroniser maintenant")', async () => {
    const u = userEvent.setup();
    const { router } = renderApp('/', { as: 'etu.mbarga' });
    await screen.findByRole('heading', { level: 1, name: /Aïcha/ });
    // Moodle starts rejecting the token.
    const { db } = await import('../mocks/db.ts');
    db.users.find((x) => x.id === 'u-mbarga')!.moodleTokenExpired = true;
    const pill = screen.getAllByRole('button', { name: /État de synchronisation/ })[0]!;
    await u.click(pill);
    const popover = await screen.findByRole('dialog', { name: 'Synchronisation' });
    await u.click(within(popover).getByRole('button', { name: 'Synchroniser maintenant' }));
    expect(await screen.findByRole('dialog', { name: /Reconnexion requise/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    // "Plus tard" keeps the user where they are.
    await u.click(screen.getByRole('button', { name: 'Plus tard' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Reconnexion requise/ })).toBeNull());
    expect(screen.getByRole('heading', { level: 1, name: /Aïcha/ })).toBeInTheDocument();
  });
});
