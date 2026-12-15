import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

describe('Media library', () => {
  afterEach(() => vi.restoreAllMocks());

  it('web: filters by type and opens an image preview; no a11y violations', async () => {
    // Node's URL.createObjectURL can't read a jsdom Blob; the bytes still come through the real fetch + MSW.
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp('/media', { as: 'etu.mbarga' });
    expect(await screen.findByRole('button', { name: /^Syllabus GL\.pdf/ })).toBeInTheDocument();
    await expectNoA11yViolations();

    const images = screen.getByRole('button', { name: 'Images' });
    await user.click(images);
    expect(images).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^Syllabus GL\.pdf/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Maquette accueil\.png/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Maquette accueil.png' });
    expect(await within(dialog).findByRole('img', { name: 'Maquette accueil.png' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Télécharger' })).toBeInTheDocument();
    await expectNoA11yViolations(dialog);
  });

  it('desktop: storage meter, on-device filter and bulk removal', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    const user = userEvent.setup();
    renderApp('/media', { as: 'etu.mbarga' });
    expect(await screen.findByRole('meter', { name: 'Stockage utilisé sur cet appareil' })).toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: 'Sur l’appareil seulement' }));
    expect(screen.queryByRole('button', { name: /^Syllabus BDA|^Plan Bases de données avancées\.pdf/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Sélectionner Plan de cours IHM.pdf' }));
    await user.click(screen.getByRole('button', { name: 'Supprimer de l’appareil (1)' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer de l’appareil' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Plan de cours IHM\.pdf/ })).not.toBeInTheDocument());
    await expectNoA11yViolations();
  });
});
