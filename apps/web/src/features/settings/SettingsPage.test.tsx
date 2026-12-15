import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

describe('Settings', () => {
  it('theme "Sombre" applies instantly and persists', async () => {
    const user = userEvent.setup();
    renderApp('/settings', { as: 'etu.mbarga' });
    const dark = await screen.findByRole('radio', { name: 'Sombre' });
    await user.click(dark);
    expect(dark).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(JSON.parse(localStorage.getItem('mc:prefs') ?? '{}')).toMatchObject({ theme: 'dark' });
    await user.click(screen.getByRole('radio', { name: 'Clair' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    await expectNoA11yViolations();
  });

  it('switching the language to English updates headings and <html lang>', async () => {
    const user = userEvent.setup();
    renderApp('/settings', { as: 'etu.mbarga' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Paramètres' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Langue de l’interface'), 'en');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 2, name: 'Appearance' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    expect(JSON.parse(localStorage.getItem('mc:prefs') ?? '{}')).toMatchObject({ language: 'en' });
  });

  it('"Réduire les animations" toggles the preference', async () => {
    const user = userEvent.setup();
    renderApp('/settings', { as: 'etu.mbarga' });
    const sw = await screen.findByRole('switch', { name: 'Réduire les animations' });
    await user.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.classList.contains('reduce-motion')).toBe(true);
  });
});

describe('Settings (desktop client)', () => {
  it('shows device storage and clears the file cache after confirmation', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    const user = userEvent.setup();
    renderApp('/settings', { as: 'etu.mbarga' });
    const meter = await screen.findByRole('meter', { name: 'Espace utilisé par les fichiers téléchargés' });
    expect(meter.getAttribute('aria-valuetext')).toMatch(/utilisés sur cet appareil/);
    await user.click(screen.getByRole('button', { name: 'Vider le cache des fichiers' }));
    expect(await screen.findByText('Vos brouillons et vos éléments en attente d’envoi ne sont jamais supprimés.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Vider le cache' }));
    await waitFor(() => expect(screen.getByText('Aucun fichier téléchargé sur cet appareil.')).toBeInTheDocument(), { timeout: 8000 });
    expect(screen.getByRole('button', { name: 'Changer de profil' })).toBeInTheDocument();
  });
});
