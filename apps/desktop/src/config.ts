import type { SecretBox } from './crypto/secret-box.ts';

/** Everything the local backend needs from its host (Electron main, or a test). */
export interface LocalOptions {
  /** Root for master.db, profiles/*.db and downloaded files. */
  dataDir: string;
  /** Central API base, e.g. http://localhost:5000/api/v1 */
  centralUrl: string;
  secretBox: SecretBox;
  /** Shown to the user/admin in the device list, e.g. the computer name. */
  deviceName: string;
  /** Fast negative connectivity hint (Electron net.isOnline); real reachability is probed. */
  isOnline?: () => boolean;
  /** Sync timing (overridable for tests). */
  sync?: { onlineIntervalMs?: number; offlineMinMs?: number; offlineMaxMs?: number; debounceMs?: number };
}

export const LOCAL_OPTIONS = Symbol('MC_LOCAL_OPTIONS');
