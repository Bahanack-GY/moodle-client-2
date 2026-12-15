/**
 * @mc/sync — the sync decision logic, shared by both tiers.
 *
 * Ported from the previous prototype (backend/src/sync/diagnose.js + resolve.js),
 * which was the most solid part of that codebase. This file holds the PURE
 * decision logic only (no I/O), so it is unit-testable and identical on the
 * desktop client and the central server.
 *
 * Invariants carried over:
 *  - A run always PUSHes before it PULLs.
 *  - The new cursor is the server time minus SAFE_DELTA_SEC (absorbs clock skew).
 *  - A record created offline (serverId === null) is always PUSHed.
 *  - On a true conflict there is no merge and no prompt: the OWNER wins
 *    (owner table below). Scenario S12 requires the user to be *informed*, so
 *    resolve() returns enough for the UI to show what happened.
 */

import { SyncStatus } from '@mc/types';

/** Seconds subtracted from server time when saving the cursor. */
export const SAFE_DELTA_SEC = 60;

export type SyncAction = 'NOTHING' | 'PULL' | 'PUSH' | 'CONFLICT';

/** Entity kinds the sync engine knows about. */
export type EntityKind =
  | 'profile'
  | 'course'
  | 'section'
  | 'module'
  | 'resource'
  | 'calendar_event'
  | 'assignment'
  | 'assignment_submission'
  | 'grade'
  | 'chat_message'
  | 'submission_grade'
  | 'quiz'
  | 'quiz_attempt';

/**
 * Who owns an entity when both sides changed it.
 * SERVER: content authored centrally (Moodle is the source of truth).
 * CLIENT: work the user produced on this device (their submission, profile,
 *         chat message, quiz attempt) — never silently discarded.
 */
export const OWNER: Readonly<Record<EntityKind, 'SERVER' | 'CLIENT'>> = {
  profile: 'CLIENT',
  course: 'SERVER',
  section: 'SERVER',
  module: 'SERVER',
  resource: 'SERVER',
  calendar_event: 'SERVER',
  assignment: 'SERVER',
  assignment_submission: 'CLIENT',
  grade: 'SERVER',
  // A grade entered offline that collides with another grader's change: the server copy wins, the teacher is told.
  submission_grade: 'SERVER',
  chat_message: 'CLIENT',
  quiz: 'SERVER',
  quiz_attempt: 'CLIENT',
};

export interface LocalSyncState {
  serverId: number | null;
  syncStatus: SyncStatus;
}

/**
 * Decide what to do with one record.
 * @param local              the local copy (or null if it only exists on the server)
 * @param serverTimemodified last-modified on the server (unix s), or null if absent there
 * @param cursor             last successful sync cursor (unix s), or null on first sync
 */
export function diagnose(
  local: LocalSyncState | null,
  serverTimemodified: number | null,
  cursor: number | null,
): SyncAction {
  // Exists only on the server -> bring it down.
  if (local === null) return serverTimemodified === null ? 'NOTHING' : 'PULL';

  // Created offline, never pushed -> must go up.
  if (local.serverId === null) return 'PUSH';

  const localChanged = local.syncStatus === SyncStatus.PENDING_PUSH;
  const serverChanged =
    serverTimemodified !== null && (cursor === null || serverTimemodified > cursor);

  if (localChanged && serverChanged) return 'CONFLICT';
  if (localChanged) return 'PUSH';
  if (serverChanged) return 'PULL';
  return 'NOTHING';
}

export interface ConflictResolution {
  kind: EntityKind;
  winner: 'SERVER' | 'CLIENT';
  /** What the engine should do next for this record. */
  action: 'PULL' | 'PUSH';
  /** Human-readable note for the S12 "you were informed" requirement. */
  message: string;
}

/** Resolve a CONFLICT by ownership. */
export function resolve(kind: EntityKind): ConflictResolution {
  const winner = OWNER[kind];
  return {
    kind,
    winner,
    action: winner === 'SERVER' ? 'PULL' : 'PUSH',
    message:
      winner === 'SERVER'
        ? `This ${kind.replace('_', ' ')} was also changed on the server; the server version was kept.`
        : `This ${kind.replace('_', ' ')} was also changed on the server; your version was kept and sent.`,
  };
}

/** Cursor to persist after a successful run. */
export function nextCursor(serverTime: number): number {
  return serverTime - SAFE_DELTA_SEC;
}
