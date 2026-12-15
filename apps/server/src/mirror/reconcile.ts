/**
 * Diff an existing set of rows (keyed by Moodle serverId) against what Moodle
 * just returned, touching only what actually changed.
 *
 * Why it matters: the mirror runs on every sync pull. Blindly upserting would
 * bump every row's version each time, so every pull would resend everything
 * and every push would look like a conflict.
 *
 * Framework-free and unit-tested.
 */
export interface ExistingRow {
  id: string;
  serverId: number | null;
}

export interface Incoming<D> {
  serverId: number;
  data: D;
}

export interface Diff<D> {
  toCreate: Incoming<D>[];
  toUpdate: { id: string; data: D }[];
  /** ids of rows whose serverId Moodle no longer returns (server wins: delete) */
  toDelete: string[];
  unchanged: number;
}

export function diffRows<E extends ExistingRow, D extends object>(
  existing: E[],
  incoming: Incoming<D>[],
): Diff<D> {
  const byServerId = new Map<number, E>();
  for (const row of existing) if (row.serverId !== null) byServerId.set(row.serverId, row);

  const seen = new Set<number>();
  const diff: Diff<D> = { toCreate: [], toUpdate: [], toDelete: [], unchanged: 0 };

  for (const item of incoming) {
    if (seen.has(item.serverId)) continue; // Moodle occasionally repeats an item; first wins
    seen.add(item.serverId);
    const row = byServerId.get(item.serverId);
    if (!row) diff.toCreate.push(item);
    else if (differs(row as unknown as Record<string, unknown>, item.data as Record<string, unknown>)) diff.toUpdate.push({ id: row.id, data: item.data });
    else diff.unchanged += 1;
  }

  for (const row of existing) {
    if (row.serverId !== null && !seen.has(row.serverId)) diff.toDelete.push(row.id);
  }
  return diff;
}

/** True if any field present in `next` differs from `current` (dates compared by time). */
export function differs(current: Record<string, unknown>, next: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(next)) {
    if (!same(current[key], value)) return true;
  }
  return false;
}

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) {
    const ta = a instanceof Date ? a.getTime() : a === null || a === undefined ? null : new Date(a as string).getTime();
    const tb = b instanceof Date ? b.getTime() : b === null || b === undefined ? null : new Date(b as string).getTime();
    return ta === tb;
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  return (a ?? null) === (b ?? null);
}
