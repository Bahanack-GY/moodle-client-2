import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { prefetch } from './prefetch.ts';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('prefetch (bounded parallel Moodle fetches)', () => {
  test('never runs more than `limit` calls at once, and returns each result by key', async () => {
    let active = 0;
    let peak = 0;
    const out = prefetch([1, 2, 3, 4, 5, 6, 7], async (k) => {
      active++;
      peak = Math.max(peak, active);
      await tick(10);
      active--;
      return k * 10;
    }, 3);
    assert.deepEqual(await Promise.all([...out.values()]), [10, 20, 30, 40, 50, 60, 70]);
    assert.equal(peak, 3);
  });

  test('a failed call rejects only where it is awaited, and frees its slot', async () => {
    const out = prefetch(['a', 'b', 'c'], async (k) => {
      await tick(5);
      if (k === 'a') throw new Error('boom');
      return k;
    }, 1);
    await assert.rejects(out.get('a')!, /boom/);
    assert.equal(await out.get('c')!, 'c');
  });
});
