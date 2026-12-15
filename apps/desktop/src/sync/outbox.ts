import type { PushEntity } from '@mc/types';

/** Minimal shape of a Prisma transaction client that can touch the outbox. */
interface OutboxTx {
  syncOutbox: {
    upsert(args: {
      where: { entity_entityId: { entity: string; entityId: string } };
      create: { entity: string; entityId: string; op: string };
      update: { op: string; createdAt: Date; attempts: number; lastError: null };
    }): Promise<unknown>;
  };
}

/**
 * Queue a local change for push. MUST be called inside the same transaction
 * as the domain write, so a change is never saved without being queued (and
 * vice versa). Repeated edits of one record coalesce into one entry; bumping
 * createdAt marks a new revision so an in-flight push of the older revision
 * doesn't clear it.
 */
export function queueChange(tx: OutboxTx, entity: PushEntity, entityId: string, op: 'upsert' | 'delete') {
  return tx.syncOutbox.upsert({
    where: { entity_entityId: { entity, entityId } },
    create: { entity, entityId, op },
    update: { op, createdAt: new Date(), attempts: 0, lastError: null },
  });
}
