import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Mutex } from 'async-mutex';
import pRetry, { AbortError } from 'p-retry';
import { nextCursor } from '@mc/sync';
import { PUSH_RECORD_ENTITY } from '@mc/types';
import type {
  ConflictNoteDto,
  PullEntity,
  PushEntity,
  SyncChange,
  SyncPhase,
  SyncPullResponse,
  SyncPushResult,
  SyncRecord,
  SyncStateDto,
} from '@mc/types';
import { CentralApiError, CentralClient, CentralUnreachableError } from '../central/central-client.ts';
import { LOCAL_OPTIONS, type LocalOptions } from '../config.ts';
import { Databases, type UserClient } from '../db/databases.service.ts';
import { LOCAL_ENTITIES, PULL_ORDER, toLocalFields } from './local-entities.ts';

/** The device was unlinked (token revoked) — the user must add the profile again. */
export class DeviceNotLinkedError extends Error {}

const PUSH_BATCH = 200;

/**
 * Desktop sync engine (ADR-004). One profile is active (the logged-in one).
 *
 * Cycle: probe central -> exchange device token -> PUSH outbox -> PULL changes
 * (one transaction, cursor saved with it) -> schedule next cycle.
 *  - S6: coming back online triggers a cycle immediately; "Synchronisé à HH:MM".
 *  - S7: a cut mid-push is retried idempotently (shared ids); a cut mid-pull
 *    rolls back the whole pull (nothing half-applied, cursor unchanged).
 *  - S11: Moodle token rejected -> phase 'reauth', local work kept and queued.
 *  - S12: conflicts become ConflictNotes shown to the user.
 */
@Injectable()
export class SyncEngine implements OnModuleDestroy {
  private readonly log = new Logger(SyncEngine.name);
  private readonly mutex = new Mutex();
  private readonly central: CentralClient;
  private active: string | null = null;
  private online = false;
  private running = false;
  private lastError: string | null = null;
  private nextRetryAt: Date | null = null;
  private progress: { done: number; total: number } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private offlineDelay: number;
  private readonly tokens = new Map<string, { token: string; expiresAt: number }>();
  private readonly t: Required<NonNullable<LocalOptions['sync']>>;

  constructor(
    @Inject(Databases) private readonly dbs: Databases,
    @Inject(CentralClient) central: CentralClient,
    @Inject(LOCAL_OPTIONS) private readonly opts: LocalOptions,
  ) {
    this.central = central;
    this.t = {
      onlineIntervalMs: opts.sync?.onlineIntervalMs ?? 30_000,
      offlineMinMs: opts.sync?.offlineMinMs ?? 5_000,
      offlineMaxMs: opts.sync?.offlineMaxMs ?? 300_000,
      debounceMs: opts.sync?.debounceMs ?? 1_500,
    };
    this.offlineDelay = this.t.offlineMinMs;
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.active = null;
  }

  // ------------------------------------------------------------------ control

  activate(profileId: string): void {
    this.active = profileId;
    this.lastError = null;
    this.schedule(0);
  }

  deactivate(profileId: string): void {
    if (this.active !== profileId) return;
    this.active = null;
    if (this.timer) clearTimeout(this.timer);
  }

  /** A local change was written: sync soon (debounced), so "envoyé" follows quickly when online. */
  poke(): void {
    if (this.active) this.schedule(this.t.debounceMs);
  }

  /** "Synchroniser maintenant": run a cycle (or join the one in progress) and return the state. */
  async runNow(profileId: string): Promise<SyncStateDto> {
    this.active = profileId;
    if (this.cycling) {
      this.rerun = true;
      await this.mutex.waitForUnlock();
    } else {
      await this.cycle();
    }
    return this.status(profileId);
  }

  async pendingCount(profileId: string): Promise<number> {
    const db = await this.dbs.forProfile(profileId);
    return db.syncOutbox.count();
  }

  async status(profileId: string): Promise<SyncStateDto> {
    const db = await this.dbs.forProfile(profileId);
    const [pendingCount, state, lu, notes] = await Promise.all([
      db.syncOutbox.count(),
      db.syncState.findUnique({ where: { id: 'singleton' } }),
      db.localUser.findUnique({ where: { id: profileId } }),
      db.conflictNote.findMany({ where: { seenAt: null }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    const isActive = this.active === profileId;
    let phase: SyncPhase;
    if (isActive && this.running) phase = 'syncing';
    else if (!isActive || !this.online) phase = 'offline';
    else if (lu?.moodleTokenExpired) phase = 'reauth';
    else if (this.lastError) phase = 'error';
    else if (pendingCount > 0) phase = 'pending';
    else phase = 'synced';
    return {
      phase,
      pendingCount,
      lastSyncedAt: state?.lastSyncedAt?.toISOString() ?? null,
      lastError: phase === 'error' ? this.lastError : null,
      nextRetryAt: this.nextRetryAt?.toISOString() ?? null,
      progress: this.running ? this.progress : null,
      conflicts: notes.map((n) => ({ entity: n.entity, label: n.label, message: n.message })),
    };
  }

  async conflicts(profileId: string): Promise<ConflictNoteDto[]> {
    const db = await this.dbs.forProfile(profileId);
    const notes = await db.conflictNote.findMany({ where: { seenAt: null }, orderBy: { createdAt: 'desc' } });
    return notes.map((n) => ({ id: n.id, entity: n.entity, label: n.label, message: n.message, createdAt: n.createdAt.toISOString() }));
  }

  async markConflictSeen(profileId: string, id: string): Promise<void> {
    const db = await this.dbs.forProfile(profileId);
    await db.conflictNote.updateMany({ where: { id }, data: { seenAt: new Date() } });
  }

  /** A short-lived central access token for this profile (device-token exchange, cached). */
  async centralAccessToken(profileId: string): Promise<string> {
    const cached = this.tokens.get(profileId);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const db = await this.dbs.forProfile(profileId);
    const lu = await db.localUser.findUnique({ where: { id: profileId } });
    if (!lu?.deviceTokenEnc) throw new DeviceNotLinkedError('No device link for this profile');
    const deviceToken = this.opts.secretBox.decrypt(lu.deviceTokenEnc);
    try {
      const res = await this.central.exchangeDeviceToken(deviceToken);
      this.tokens.set(profileId, { token: res.accessToken, expiresAt: Date.now() + res.expiresIn * 1000 });
      return res.accessToken;
    } catch (err) {
      if (err instanceof CentralApiError && err.status === 401) throw new DeviceNotLinkedError('Device unlinked');
      throw err;
    }
  }

  // ------------------------------------------------------------------ the cycle

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.cycle(), ms);
    this.timer.unref?.();
  }

  /**
   * Single-flight: a trigger (timer, poke, activate) that arrives while a
   * cycle is running only sets `rerun`; the running cycle then schedules ONE
   * follow-up. Without this, two timer chains could interleave forever and
   * keep the engine permanently "syncing" (caught by the S7 e2e test).
   */
  private cycling = false;
  private rerun = false;

  private async cycle(): Promise<void> {
    if (!this.active) return;
    if (this.cycling) {
      this.rerun = true;
      return;
    }
    this.cycling = true;
    if (this.timer) clearTimeout(this.timer);
    let nextDelay: number;
    try {
      nextDelay = await this.cycleBody(this.active);
    } finally {
      this.cycling = false;
    }
    if (!this.active) return;
    const delay = this.rerun ? Math.min(nextDelay, this.t.debounceMs) : nextDelay;
    this.rerun = false;
    this.schedule(delay);
  }

  /** One connectivity check + sync; returns the delay before the next cycle. */
  private async cycleBody(profileId: string): Promise<number> {
    const hinted = this.opts.isOnline?.() ?? true; // false is reliable, true is not (ADR-004)
    const reachable = hinted && (await this.central.isReachable());
    if (!reachable) return this.goOffline();
    this.online = true;
    this.offlineDelay = this.t.offlineMinMs;

    try {
      await this.syncOnce(profileId);
      this.lastError = null;
      this.nextRetryAt = null;
      return this.t.onlineIntervalMs;
    } catch (err) {
      if (err instanceof CentralUnreachableError) return this.goOffline();
      this.lastError =
        err instanceof DeviceNotLinkedError
          ? "Cet appareil n'est plus autorisé pour ce compte. Ajoutez à nouveau votre profil."
          : 'La synchronisation a échoué. Nouvel essai automatique.';
      this.log.warn(`sync failed: ${(err as Error).message}`);
      this.nextRetryAt = new Date(Date.now() + this.t.offlineMinMs * 4);
      return this.t.offlineMinMs * 4;
    }
  }

  /** Mark offline and return the (exponentially growing) delay before the next probe. */
  private goOffline(): number {
    this.online = false;
    const delay = this.offlineDelay;
    this.nextRetryAt = new Date(Date.now() + delay);
    this.offlineDelay = Math.min(this.offlineDelay * 2, this.t.offlineMaxMs);
    return delay;
  }

  private runSeq = 0;
  private debug(msg: string): void {
    if (process.env.MC_SYNC_DEBUG) this.log.log(`[debug] ${msg}`);
  }

  /** One push+pull run for a profile. Never overlaps with itself. */
  syncOnce(profileId: string): Promise<{ pushed: number; pulled: number; conflicts: number }> {
    const run = ++this.runSeq;
    this.debug(`run ${run}: queued`);
    return this.mutex.runExclusive(async () => {
      this.debug(`run ${run}: start`);
      const db = await this.dbs.forProfile(profileId);
      this.running = true;
      this.progress = { done: 0, total: 2 };
      const log = await db.syncLog.create({ data: { status: 'RUNNING' } });
      try {
        const token = await this.withRetry(() => this.centralAccessToken(profileId));
        const pushStats = await this.push(db, profileId, token);
        this.debug(`run ${run}: pushed ${pushStats.pushed}`);
        this.progress = { done: 1, total: 2 };
        const pulled = await this.pull(db, profileId, token);
        this.debug(`run ${run}: pulled ${pulled}`);
        this.progress = { done: 2, total: 2 };
        await db.syncLog.update({
          where: { id: log.id },
          data: { status: 'SUCCESS', finishedAt: new Date(), pushed: pushStats.pushed, pulled, conflicts: pushStats.conflicts },
        });
        return { pushed: pushStats.pushed, pulled, conflicts: pushStats.conflicts };
      } catch (err) {
        await db.syncLog.update({
          where: { id: log.id },
          data: { status: 'ERROR', finishedAt: new Date(), errorMessage: (err as Error).message.slice(0, 500) },
        });
        throw err;
      } finally {
        this.running = false;
        this.progress = null;
        this.debug(`run ${run}: end`);
      }
    });
  }

  /** Quick retries for network blips; real outages are handled by the cycle backoff. */
  private withRetry<T>(fn: () => Promise<T>): Promise<T> {
    return pRetry(
      async () => {
        try {
          return await fn();
        } catch (err) {
          if (err instanceof CentralUnreachableError) throw err; // retryable
          throw new AbortError(err as Error);
        }
      },
      { retries: 2, minTimeout: 500, maxTimeout: 2_000, randomize: true },
    );
  }

  // ------------------------------------------------------------------ push

  private async push(db: UserClient, profileId: string, token: string) {
    let pushed = 0;
    let conflicts = 0;
    for (;;) {
      const items = await db.syncOutbox.findMany({ orderBy: { createdAt: 'asc' }, take: PUSH_BATCH });
      if (items.length === 0) break;
      // Step 1 for submissions with attachments: their bytes go up first (idempotent by file id).
      for (const item of items) {
        if (item.entity === 'assignment_submission') await this.uploadSubmissionFiles(db, profileId, token, item.entityId);
      }
      const changes: SyncChange[] = [];
      for (const item of items) {
        const change = await this.buildChange(db, item.entity as PushEntity, item.entityId, item.op as 'upsert' | 'delete');
        if (change) changes.push(change);
        else await db.syncOutbox.delete({ where: { id: item.id } }); // nothing left to send
      }
      if (changes.length === 0) continue;

      const res = await this.withRetry(() => this.central.push(token, changes));
      if (res.moodle === 'reauth') await db.localUser.update({ where: { id: profileId }, data: { moodleTokenExpired: true } });

      let progressed = false;
      for (const result of res.results) {
        const item = items.find((i) => i.entity === result.entity && i.entityId === result.id);
        if (!item) continue;
        const outcome = await this.applyPushResult(db, item, result);
        if (outcome !== 'kept') progressed = true;
        if (outcome === 'applied') pushed += 1;
        if (outcome === 'conflict') conflicts += 1;
      }
      // Everything left wants a retry (Moodle down / token expired): stop for this cycle.
      if (!progressed) break;
    }
    return { pushed, conflicts };
  }

  private async buildChange(db: UserClient, entity: PushEntity, id: string, op: 'upsert' | 'delete'): Promise<SyncChange | null> {
    if (entity === 'calendar_event') {
      const e = await db.calendarEvent.findUnique({ where: { id } });
      if (op === 'delete') return { entity, id, op, baseVersion: e?.version ?? null, data: null };
      if (!e) return null;
      return {
        entity, id, op, baseVersion: e.version,
        data: { name: e.name, description: e.description ?? '', timeStart: e.timeStart.toISOString(), timeDuration: e.timeDuration },
      };
    }
    if (entity === 'assignment_submission') {
      const s = await db.assignmentSubmission.findUnique({ where: { id }, include: { files: { orderBy: { createdAt: 'asc' } } } });
      if (!s) return null;
      return {
        entity, id, op: 'upsert', baseVersion: s.version,
        data: {
          assignmentId: s.assignmentId, state: s.state, submissionText: s.submissionText ?? '',
          // The FULL set of attachments (Moodle replaces the file set); omitted when none, to keep Moodle's files.
          ...(s.files.length ? { fileIds: s.files.map((f) => f.id) } : {}),
        },
      };
    }
    if (entity === 'quiz_attempt') {
      const a = await db.quizAttempt.findUnique({ where: { id } });
      if (!a) return null;
      return { entity, id, op: 'upsert', baseVersion: a.version, data: { answers: JSON.parse(a.answers), finish: a.finishRequested } };
    }
    if (entity === 'submission_grade') {
      const s = await db.assignmentSubmission.findUnique({ where: { id } });
      if (!s || s.grade === null) return null;
      return { entity, id, op: 'upsert', baseVersion: s.version, data: { grade: s.grade, feedback: s.feedback ?? '' } };
    }
    const m = await db.chatMessage.findUnique({ where: { id } });
    if (!m) return null;
    return {
      entity, id, op: 'upsert', baseVersion: m.version,
      data: { conversationKey: m.conversationKey, recipientMoodleUserId: m.recipientMoodleUserId, body: m.body, sentAt: m.sentAt.toISOString() },
    };
  }

  private async applyPushResult(
    db: UserClient,
    item: { id: string; entity: string; entityId: string; op: string; createdAt: Date; attempts: number },
    r: SyncPushResult,
  ): Promise<'applied' | 'conflict' | 'rejected' | 'kept'> {
    const entity = r.entity;
    const recordEntity = PUSH_RECORD_ENTITY[entity]; // e.g. submission_grade -> assignment_submission
    const model = LOCAL_ENTITIES[recordEntity].model;
    return db.$transaction(async (tx) => {
      // Was the record edited again while this push was in flight? Then keep it queued.
      const current = await tx.syncOutbox.findUnique({ where: { id: item.id } });
      const stillCurrent = !!current && current.createdAt.getTime() === item.createdAt.getTime();
      const delegate = (tx as unknown as Record<string, ModelDelegate>)[model]!;
      const label = await this.labelOf(tx as unknown as UserClient, entity, r.id);

      if (r.status === 'retry') {
        if (current) await tx.syncOutbox.update({ where: { id: item.id }, data: { attempts: item.attempts + 1, lastError: r.message ?? null } });
        // Central lost some uploads (e.g. cleaned up): send those bytes again next time.
        if (r.message?.startsWith('UPLOAD_MISSING:')) {
          await tx.submissionFile.updateMany({ where: { id: { in: r.message.slice('UPLOAD_MISSING:'.length).split(',') } }, data: { uploaded: false } });
        }
        return 'kept';
      }

      if (r.status === 'applied') {
        if (item.op === 'delete') {
          await delegate.deleteMany({ where: { id: r.id } });
        } else {
          await delegate.updateMany({
            where: { id: r.id },
            data: {
              version: r.version ?? null,
              ...(r.serverId !== undefined ? { serverId: r.serverId } : {}),
              lastSyncedAt: new Date(),
              ...(stillCurrent ? { syncStatus: 'SYNCED' } : {}),
            },
          });
        }
        if (stillCurrent) await tx.syncOutbox.delete({ where: { id: item.id } });
        if (entity === 'assignment_submission') {
          // Central discards the bytes once Moodle has them; a later edit must send the full set again.
          await tx.submissionFile.updateMany({ where: { submissionId: r.id }, data: { uploaded: false } });
        }
        if (r.message) await tx.conflictNote.create({ data: { entity, entityId: r.id, label, message: r.message } });
        return 'applied';
      }

      if (r.status === 'conflict') {
        // Server-owned record changed on both sides: the server copy wins (S12).
        if (r.serverCopy) await this.upsertRecord(tx as unknown as UserClient, recordEntity, r.serverCopy);
        else await delegate.deleteMany({ where: { id: r.id } });
        if (current) await tx.syncOutbox.delete({ where: { id: item.id } });
        await tx.conflictNote.create({ data: { entity, entityId: r.id, label, message: r.message ?? 'La version du serveur a été conservée.' } });
        return 'conflict';
      }

      // rejected: will never succeed as is. Keep the row (marked) so the user sees it, stop retrying.
      await delegate.updateMany({ where: { id: r.id }, data: { syncStatus: 'CONFLICT' } });
      if (current) await tx.syncOutbox.delete({ where: { id: item.id } });
      await tx.conflictNote.create({ data: { entity, entityId: r.id, label, message: r.message ?? 'Modification refusée par le serveur.' } });
      return 'rejected';
    });
  }

  private async uploadSubmissionFiles(db: UserClient, profileId: string, token: string, submissionId: string): Promise<void> {
    const files = await db.submissionFile.findMany({ where: { submissionId, uploaded: false } });
    for (const f of files) {
      const data = readFileSync(path.join(this.dbs.filesDir(profileId), 'submissions', f.localPath));
      await this.withRetry(() => this.central.uploadSubmissionFile(token, { id: f.id, filename: f.filename, mimeType: f.mimeType, data }));
      await db.submissionFile.update({ where: { id: f.id }, data: { uploaded: true } });
    }
  }

  private async labelOf(db: UserClient, entity: string, id: string): Promise<string> {
    if (entity === 'calendar_event') return (await db.calendarEvent.findUnique({ where: { id } }))?.name ?? 'Événement';
    if (entity === 'quiz_attempt') {
      const a = await db.quizAttempt.findUnique({ where: { id }, include: { quiz: true } });
      return a?.quiz.name ?? 'Quiz';
    }
    if (entity === 'assignment_submission' || entity === 'submission_grade') {
      const s = await db.assignmentSubmission.findUnique({ where: { id }, include: { assignment: true } });
      return (entity === 'submission_grade' ? 'Note — ' : '') + (s?.assignment.name ?? 'Devoir');
    }
    return 'Message';
  }

  // ------------------------------------------------------------------ pull

  private async pull(db: UserClient, profileId: string, token: string): Promise<number> {
    const state = await db.syncState.findUnique({ where: { id: 'singleton' } });
    const res: SyncPullResponse = await this.withRetry(() => this.central.pull(token, state?.cursor ?? null));

    const pending = new Set((await db.syncOutbox.findMany({ select: { entity: true, entityId: true } })).map((o) => `${o.entity}:${o.entityId}`));
    let pulled = 0;

    // One transaction: an interrupted pull leaves nothing half-applied (S7).
    await db.$transaction(
      async (tx) => {
        const t = tx as unknown as UserClient;
        for (const entity of PULL_ORDER) {
          for (const rec of res.changes[entity] ?? []) {
            if (pending.has(`${entity}:${rec.id}`)) continue; // local change waiting to be pushed wins for now
            await this.upsertRecord(t, entity, rec);
            pulled += 1;
          }
        }
        // Deletions: children first. Never delete what has local, unsynced work.
        for (const entity of [...PULL_ORDER].reverse()) {
          const live = res.liveIds[entity];
          if (!live) continue;
          const cfg = LOCAL_ENTITIES[entity];
          const delegate = (t as unknown as Record<string, ModelDelegate>)[cfg.model]!;
          const keep = new Set(live);
          const rows = (await delegate.findMany({ select: { id: true, ...(cfg.bookkeeping ? { syncStatus: true } : {}) } })) as { id: string; syncStatus?: string }[];
          const gone = rows.filter((r) => !keep.has(r.id) && !pending.has(`${entity}:${r.id}`) && (r.syncStatus ?? 'SYNCED') === 'SYNCED').map((r) => r.id);
          if (gone.length) await delegate.deleteMany({ where: { id: { in: gone } } });
        }
        await t.syncState.upsert({
          where: { id: 'singleton' },
          create: { id: 'singleton', cursor: new Date(nextCursor(Date.parse(res.serverTime) / 1000) * 1000), lastSyncedAt: new Date() },
          update: { cursor: new Date(nextCursor(Date.parse(res.serverTime) / 1000) * 1000), lastSyncedAt: new Date(), lastError: null },
        });
        if (res.moodle === 'reauth' || res.moodle === 'ok') {
          await t.localUser.update({ where: { id: profileId }, data: { moodleTokenExpired: res.moodle === 'reauth' } });
        }
      },
      { timeout: 120_000, maxWait: 30_000 },
    );
    return pulled;
  }

  /** Insert-or-update one pulled record, displacing a stale row that holds the same natural key. */
  private async upsertRecord(db: UserClient, entity: PullEntity, rec: SyncRecord): Promise<void> {
    const cfg = LOCAL_ENTITIES[entity];
    const delegate = (db as unknown as Record<string, ModelDelegate>)[cfg.model]!;
    const fields = toLocalFields(entity, rec.data);
    if (cfg.naturalKey) {
      const key = Object.fromEntries(cfg.naturalKey.map((k) => [k, fields[k]]));
      if (Object.values(key).every((v) => v !== null && v !== undefined)) {
        await delegate.deleteMany({ where: { ...key, id: { not: rec.id } } });
      }
    }
    const book = {
      ...(cfg.hasVersion ? { version: rec.version } : {}),
      ...(cfg.bookkeeping ? { syncStatus: 'SYNCED', lastSyncedAt: new Date() } : {}),
    };
    await delegate.upsert({ where: { id: rec.id }, create: { id: rec.id, ...fields, ...book }, update: { ...fields, ...book } });
  }
}

/** The subset of a Prisma model delegate the generic sync code uses. */
interface ModelDelegate {
  upsert(args: unknown): Promise<unknown>;
  updateMany(args: unknown): Promise<unknown>;
  deleteMany(args: unknown): Promise<unknown>;
  findMany(args: unknown): Promise<unknown[]>;
}
