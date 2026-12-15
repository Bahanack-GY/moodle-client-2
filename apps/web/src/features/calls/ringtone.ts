/**
 * Ringtone (incoming) and ringback (outgoing), synthesised with Web Audio: no
 * audio file to ship, quiet, and it never outlasts the 30 s ring window. The
 * user can mute it (remembered on this device). If the browser blocks audio
 * before any click, it simply stays silent: the visual notice is the alert.
 */
const MUTE_KEY = 'mc:ringtone-muted';
const MAX_RING_MS = 35_000;

export function isRingtoneMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setRingtoneMuted(muted: boolean) {
  try {
    if (muted) localStorage.setItem(MUTE_KEY, '1');
    else localStorage.removeItem(MUTE_KEY);
  } catch {
    /* private mode: not remembered */
  }
}

type Kind = 'incoming' | 'ringback';

/** Plays until the returned function is called (or MAX_RING_MS). */
export function playTone(kind: Kind): () => void {
  const g = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext };
  const Ctx = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctx) return () => {};
  let ctx: AudioContext;
  try {
    ctx = new Ctx();
  } catch {
    return () => {};
  }
  void ctx.resume().catch(() => {});
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.connect(ctx.destination);
  // incoming: two short soft chimes every 3 s; ringback: one low beep every 4 s.
  const pattern = kind === 'incoming' ? { period: 3, beeps: [{ at: 0, f: 660 }, { at: 0.35, f: 880 }], len: 0.25, vol: 0.06 } : { period: 4, beeps: [{ at: 0, f: 440 }], len: 1, vol: 0.025 };
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.connect(gain);
  osc.start();

  const schedule = (from: number) => {
    for (const b of pattern.beeps) {
      const t = from + b.at;
      osc.frequency.setValueAtTime(b.f, t);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(pattern.vol, t + 0.02);
      gain.gain.setValueAtTime(pattern.vol, t + pattern.len - 0.05);
      gain.gain.linearRampToValueAtTime(0, t + pattern.len);
    }
  };
  let next = ctx.currentTime + 0.05;
  schedule(next);
  const timer = setInterval(() => {
    next += pattern.period;
    schedule(next);
  }, pattern.period * 1000);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    clearTimeout(cap);
    try {
      osc.stop();
    } catch {
      /* already stopped */
    }
    void ctx.close().catch(() => {});
  };
  const cap = setTimeout(stop, MAX_RING_MS);
  return stop;
}
