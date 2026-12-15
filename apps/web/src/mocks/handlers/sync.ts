import { ApiErrorCode, type SyncStateDto } from '@mc/types';
import { db, flushPending, pendingItems, scenario } from '../db.ts';
import { error, HttpResponse, route, type MockRoute } from '../http.ts';
import type { MockUser } from '../data/seed.ts';
import { flushQuizzes, quizPendingCount } from './quizzes.ts';

const SYNC_MS = 2500;

export function computeSync(user: MockUser): SyncStateDto {
  const base: SyncStateDto = {
    phase: 'synced',
    pendingCount: pendingItems(user.moodleUserId).total + quizPendingCount(),
    lastSyncedAt: db.sync.lastSyncedAt,
    lastError: null,
    nextRetryAt: null,
    progress: null,
    conflicts: [],
  };
  // Finish a running sync lazily.
  if (db.sync.syncingUntil && Date.now() >= db.sync.syncingUntil) {
    db.sync.syncingUntil = null;
    flushPending();
    flushQuizzes();
    base.pendingCount = 0;
    base.lastSyncedAt = db.sync.lastSyncedAt;
  }
  const forced = scenario.syncPhase;
  if (forced) {
    const pending = Math.max(base.pendingCount, forced === 'pending' || forced === 'offline' || forced === 'reauth' || forced === 'error' ? 3 : 0);
    return {
      ...base,
      phase: forced,
      pendingCount: forced === 'synced' ? 0 : pending,
      lastError: forced === 'error' ? 'Le serveur central n’a pas répondu à temps.' : null,
      nextRetryAt: forced === 'error' ? new Date(Date.now() + 5 * 60_000).toISOString() : null,
      progress: forced === 'syncing' ? { done: 2, total: 5 } : null,
    };
  }
  if (user.moodleTokenExpired) return { ...base, phase: 'reauth' };
  if (db.sync.syncingUntil) {
    const total = Math.max(db.sync.total, 1);
    const elapsed = 1 - (db.sync.syncingUntil - Date.now()) / SYNC_MS;
    return { ...base, phase: 'syncing', progress: db.sync.total ? { done: Math.min(total, Math.floor(elapsed * total)), total } : null };
  }
  return { ...base, phase: base.pendingCount > 0 ? 'pending' : 'synced' };
}

export const syncRoutes: MockRoute[] = [
  route('sync', 'get', '/sync/status', ({ user }) => HttpResponse.json(computeSync(user))),

  route('sync', 'post', '/sync/now', ({ user }) => {
    if (user.moodleTokenExpired || scenario.syncPhase === 'reauth') {
      return error(401, ApiErrorCode.MOODLE_REAUTH_REQUIRED, 'Moodle token rejected');
    }
    if (scenario.syncPhase === 'offline') return error(503, ApiErrorCode.MOODLE_UNREACHABLE, 'Central unreachable');
    if (scenario.syncPhase) scenario.syncPhase = undefined; // a manual sync clears a forced demo state
    if (!db.sync.syncingUntil) {
      db.sync.total = pendingItems(user.moodleUserId).total + quizPendingCount();
      db.sync.syncingUntil = Date.now() + SYNC_MS;
    }
    return HttpResponse.json(computeSync(user));
  }),

  route('sync', 'get', '/sync/conflicts', () => HttpResponse.json(db.conflicts)),

  route<{ id: string }>('sync', 'post', '/sync/conflicts/:id/seen', ({ params }) => {
    db.conflicts = db.conflicts.filter((c) => c.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
];
