/**
 * Where this client's backend lives. One build serves both clients:
 *  - inside Electron, the preload injects window.mc -> the LOCAL backend
 *  - in a browser, there is no window.mc -> the CENTRAL server
 *
 * Dev only: `?client=desktop` (remembered in sessionStorage) simulates the
 * Electron renderer in a plain browser so the desktop-only screens (profile
 * picker, sync status) can be developed and screenshotted against the mocks.
 */
export interface Runtime {
  client: 'web' | 'desktop';
  apiBase: string;
}

const SIM_KEY = 'mc:dev-client';
const SIMULATED_LOCAL_API = 'http://127.0.0.1:5174/api/v1';

function simulatedClient(): 'web' | 'desktop' | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  try {
    const param = new URLSearchParams(window.location.search).get('client');
    if (param === 'desktop' || param === 'web') sessionStorage.setItem(SIM_KEY, param);
    const stored = sessionStorage.getItem(SIM_KEY);
    return stored === 'desktop' || stored === 'web' ? stored : null;
  } catch {
    return null;
  }
}

export function getRuntime(): Runtime {
  if (typeof window !== 'undefined' && window.mc) return { client: 'desktop', apiBase: window.mc.apiBase };
  if (simulatedClient() === 'desktop') return { client: 'desktop', apiBase: SIMULATED_LOCAL_API };
  return {
    client: 'web',
    apiBase: import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api/v1',
  };
}

/** What this client can do. Web has no device store, so no per-file availability. */
export interface Capabilities {
  /** Files can be kept on this device (desktop local store). */
  deviceStorage: boolean;
  /** Several local profiles + offline login (desktop). */
  localProfiles: boolean;
}

export function getCapabilities(rt: Runtime = getRuntime()): Capabilities {
  const desktop = rt.client === 'desktop';
  return { deviceStorage: desktop, localProfiles: desktop };
}
