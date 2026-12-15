/**
 * Hands call signalling from the realtime inbox (src/realtime) to the call UI
 * (CallProvider) without either importing the other's React tree.
 */
import type { CallEventDto } from '@mc/types';

type BusEvent = { kind: 'call'; event: CallEventDto } | { kind: 'inbox-connected' };
type Listener = (e: BusEvent) => void;

const listeners = new Set<Listener>();

export const callBus = {
  emit(e: BusEvent) {
    for (const l of [...listeners]) {
      try {
        l(e);
      } catch {
        /* a broken listener must not stop the others */
      }
    }
  },
  on(l: Listener): () => void {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};
