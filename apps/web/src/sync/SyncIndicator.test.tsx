import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncPhase, SyncStateDto } from '@mc/types';
import i18n from '../i18n/index.ts';
import { Providers, expectNoA11yViolations } from '../test/utils.tsx';
import { SyncCardView, SyncPillFace } from './SyncIndicator.tsx';
import { describeSync } from './sync-view.ts';

const t = i18n.t.bind(i18n);
const today = new Date();
today.setHours(14, 5, 0, 0);

function state(phase: SyncPhase, extra: Partial<SyncStateDto> = {}): SyncStateDto {
  return {
    phase,
    pendingCount: 3,
    lastSyncedAt: today.toISOString(),
    lastError: null,
    nextRetryAt: null,
    progress: null,
    conflicts: [],
    ...extra,
  };
}

const EXPECTED: Record<SyncPhase, { label: RegExp; tone: string; action: RegExp | null }> = {
  reauth: { label: /^Reconnexion requise$/, tone: 'bg-destructive-subtle', action: /Se reconnecter/ },
  offline: { label: /^Hors ligne$/, tone: 'bg-offline-subtle', action: null },
  syncing: { label: /^Synchronisation…$/, tone: 'bg-info-subtle', action: /Synchroniser maintenant/ },
  pending: { label: /^3 éléments en attente$/, tone: 'bg-warning-subtle', action: /Synchroniser maintenant/ },
  synced: { label: /^Synchronisé à 14:05$/, tone: 'bg-success-subtle', action: /Synchroniser maintenant/ },
  error: { label: /^Échec de la synchronisation$/, tone: 'bg-destructive-subtle', action: /Réessayer/ },
};

describe('describeSync (desktop)', () => {
  it.each(Object.keys(EXPECTED) as SyncPhase[])('%s: label, icon, tone, action, accessible name', (phase) => {
    const v = describeSync(t, state(phase), { client: 'desktop', now: today });
    expect(v.label).toMatch(EXPECTED[phase].label);
    expect(v.short.length).toBeGreaterThan(0); // text is never dropped
    expect(v.ariaLabel).toContain('État de synchronisation');
    expect(v.ariaLabel).toContain(v.label);
    expect(v.detail.length).toBeGreaterThan(0);
  });

  it('distinct icons and tones: error is not pending, offline is not an error', () => {
    const views = (Object.keys(EXPECTED) as SyncPhase[]).map((p) => describeSync(t, state(p), { client: 'desktop', now: today }));
    expect(new Set(views.map((v) => v.icon)).size).toBe(6);
    const byPhase = Object.fromEntries(views.map((v) => [v.phase, v]));
    expect(byPhase.error!.tone).toBe('destructive');
    expect(byPhase.pending!.tone).toBe('warning');
    expect(byPhase.offline!.tone).toBe('offline'); // offline is normal, never red
  });

  it('singular pending + count in the offline accessible name', () => {
    expect(describeSync(t, state('pending', { pendingCount: 1 }), { client: 'desktop' }).label).toBe('1 élément en attente');
    const off = describeSync(t, state('offline'), { client: 'desktop' });
    expect(off.ariaLabel).toContain('3 éléments en attente');
    expect(off.detail.join(' ')).toContain('Dernière synchronisation : 14:05');
  });

  it('synced on another day shows the date; never synced is explicit', () => {
    const d = new Date(today);
    d.setDate(d.getDate() - 2);
    expect(describeSync(t, state('synced', { lastSyncedAt: d.toISOString(), pendingCount: 0 }), { client: 'desktop', now: today }).label).toMatch(/^Synchronisé le \d\d\/\d\d à 14:05$/);
    expect(describeSync(t, state('synced', { lastSyncedAt: null }), { client: 'desktop' }).label).toBe('Jamais synchronisé');
  });

  it('error shows the plain-language reason and the next automatic retry', () => {
    const retry = new Date(today.getTime() + 5 * 60_000);
    const v = describeSync(t, state('error', { lastError: 'Le serveur central n’a pas répondu à temps.', nextRetryAt: retry.toISOString() }), { client: 'desktop' });
    expect(v.detail[0]).toBe('Le serveur central n’a pas répondu à temps.');
    expect(v.detail[1]).toMatch(/Nouvel essai automatique à 14:10/);
  });

  it('web client: connectivity wording', () => {
    expect(describeSync(t, state('synced'), { client: 'web' }).label).toBe('En ligne');
    expect(describeSync(t, state('offline'), { client: 'web' }).detail[0]).toMatch(/Pas de connexion au serveur/);
  });

  it('English labels', async () => {
    await i18n.changeLanguage('en');
    expect(describeSync(i18n.t.bind(i18n), state('pending'), { client: 'desktop' }).label).toBe('3 items pending');
    expect(describeSync(i18n.t.bind(i18n), state('error'), { client: 'desktop' }).label).toBe('Sync failed');
  });
});

describe('SyncPillFace + SyncCardView render every phase', () => {
  it.each(Object.keys(EXPECTED) as SyncPhase[])('%s', async (phase) => {
    const onSyncNow = vi.fn();
    const onReconnect = vi.fn();
    const { container } = render(
      <Providers>
        <SyncPillFace state={state(phase)} client="desktop" />
        <SyncCardView state={state(phase, phase === 'syncing' ? { progress: { done: 2, total: 5 } } : {})} client="desktop" onSyncNow={onSyncNow} onReconnect={onReconnect} />
      </Providers>,
    );
    const pill = container.firstElementChild as HTMLElement;
    expect(pill.className).toContain(EXPECTED[phase].tone);
    // Icon + text, never colour alone.
    expect(pill.querySelector('svg')).not.toBeNull();
    expect(pill.textContent?.trim().length).toBeGreaterThan(0);

    const card = container.querySelector(`[data-phase="${phase}"]`) as HTMLElement;
    expect(card).not.toBeNull();
    const action = EXPECTED[phase].action;
    if (action) {
      const btn = screen.getByRole('button', { name: action });
      await userEvent.click(btn);
      expect(phase === 'reauth' ? onReconnect : onSyncNow).toHaveBeenCalledTimes(1);
    } else {
      expect(screen.queryByRole('button')).toBeNull();
      expect(card.textContent).toContain('La synchronisation reprendra automatiquement.');
    }
    if (phase === 'syncing') expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
    await expectNoA11yViolations(container);
  });

  it('"Synchroniser maintenant" is aria-disabled with an explanation while syncing', async () => {
    const onSyncNow = vi.fn();
    render(
      <Providers>
        <SyncCardView state={state('syncing')} client="desktop" onSyncNow={onSyncNow} onReconnect={() => {}} syncDisabledReason="Une synchronisation est déjà en cours." />
      </Providers>,
    );
    const btn = screen.getByRole('button', { name: /Synchroniser maintenant/ });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAccessibleDescription('Une synchronisation est déjà en cours.');
    await userEvent.click(btn);
    expect(onSyncNow).not.toHaveBeenCalled();
  });

  it('lists conflicts resolved during the last run (S12)', () => {
    render(
      <Providers>
        <SyncCardView
          state={state('synced', { pendingCount: 0, conflicts: [{ entity: 'assignment_submission', label: 'Évaluation heuristique', message: 'La version du serveur a été conservée.' }] })}
          client="desktop"
          onSyncNow={() => {}}
          onReconnect={() => {}}
        />
      </Providers>,
    );
    expect(screen.getByText(/1 conflit résolu/)).toBeInTheDocument();
    expect(screen.getByText('Évaluation heuristique')).toBeInTheDocument();
  });
});
