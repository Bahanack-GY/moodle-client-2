/** Concurrency helpers for the Moodle mirror (kept apart so they can be unit-tested without Nest). */
/** At most this many Moodle calls in flight per mirror run (polite to Moodle, still fast). */
const MOODLE_CONCURRENCY = 4;

/**
 * Starts `fn` for every key with bounded concurrency and returns each call's
 * promise by key. Rejections are marked handled here and surface where awaited.
 */
export function prefetch<K, T>(keys: K[], fn: (key: K) => Promise<T>, limit = MOODLE_CONCURRENCY): Map<K, Promise<T>> {
  const out = new Map<K, Promise<T>>();
  let active = 0;
  const queue: (() => void)[] = [];
  const slot = () => (active < limit ? (active++, Promise.resolve()) : new Promise<void>((r) => queue.push(r)));
  const release = () => {
    const next = queue.shift();
    if (next) next();
    else active--;
  };
  for (const k of new Set(keys)) {
    const p = slot().then(() => fn(k)).finally(release);
    p.catch(() => undefined);
    out.set(k, p);
  }
  return out;
}

/** Like Promise.all, but waits for every task to finish before rethrowing the first error (no half-written run left in flight). */
export async function settleAll(tasks: Promise<unknown>[]): Promise<void> {
  const results = await Promise.allSettled(tasks);
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}

