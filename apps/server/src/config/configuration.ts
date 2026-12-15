/**
 * Central server configuration, validated once at startup (fail fast, with a
 * message that says which variable is wrong). Read everywhere through
 * ConfigService<AppConfig, true>.
 */
export interface AppConfig {
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  jwtTtlSeconds: number;
  /** 32-byte key for AES-256-GCM encryption of stored Moodle tokens (M6). */
  tokenEncKey: Buffer;
  webOrigins: string[];
  superadminUsernames: Set<string>;
  moodleUrl: string;
  moodleService: string;
  /** Web clients: a user's Moodle mirror older than this is refreshed in the background. */
  mirrorMaxAgeSec: number;
  /** Realtime chat (optional): without it, chat still works through sync. */
  livekit: { wsUrl: string; apiUrl: string; apiKey: string; apiSecret: string } | null;
  /** Calls (ADR-010): an unanswered call becomes "missed" after this long. */
  callRingTimeoutMs: number;
  /** ADR-013: private directory for teacher applications' identity documents (never served publicly). */
  registrationFilesDir: string;
}

export function validateConfig(env: Record<string, unknown>): AppConfig {
  const errors: string[] = [];
  const str = (key: string, fallback?: string): string => {
    const v = env[key];
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
    if (fallback !== undefined) return fallback;
    errors.push(`${key} is required`);
    return '';
  };

  const jwtSecret = str('JWT_SECRET');
  if (jwtSecret && jwtSecret.length < 32) errors.push('JWT_SECRET must be at least 32 characters');

  const keyB64 = str('TOKEN_ENC_KEY');
  const tokenEncKey = Buffer.from(keyB64, 'base64');
  if (keyB64 && tokenEncKey.length !== 32) errors.push('TOKEN_ENC_KEY must be 32 bytes, base64-encoded');

  const port = Number(str('CENTRAL_PORT', '5000'));
  const jwtTtlSeconds = Number(str('JWT_TTL_SECONDS', '3600'));
  if (!Number.isInteger(port)) errors.push('CENTRAL_PORT must be an integer');
  if (!Number.isInteger(jwtTtlSeconds) || jwtTtlSeconds <= 0) errors.push('JWT_TTL_SECONDS must be a positive integer');
  const mirrorMaxAgeSec = Number(str('MIRROR_MAX_AGE_SEC', '180'));
  if (!Number.isInteger(mirrorMaxAgeSec) || mirrorMaxAgeSec < 0) errors.push('MIRROR_MAX_AGE_SEC must be a non-negative integer');
  const callRingTimeoutSec = Number(str('CALL_RING_TIMEOUT_SEC', '30'));
  if (!Number.isInteger(callRingTimeoutSec) || callRingTimeoutSec < 5 || callRingTimeoutSec > 120) errors.push('CALL_RING_TIMEOUT_SEC must be an integer between 5 and 120');

  const config: AppConfig = {
    port,
    databaseUrl: str('DATABASE_URL'),
    jwtSecret,
    jwtTtlSeconds,
    tokenEncKey,
    webOrigins: list(str('WEB_ORIGINS', 'http://localhost:5173')),
    superadminUsernames: new Set(list(str('SUPERADMIN_USERNAMES', '')).map((u) => u.toLowerCase())),
    moodleUrl: str('MOODLE_URL'),
    moodleService: str('MOODLE_SERVICE', 'moodle_mobile_app'),
    mirrorMaxAgeSec,
    livekit: null,
    callRingTimeoutMs: callRingTimeoutSec * 1000,
    registrationFilesDir: str('REGISTRATION_FILES_DIR', './data/registration'),
  };

  const lkUrl = str('LIVEKIT_URL', '');
  if (lkUrl) {
    const apiKey = str('LIVEKIT_API_KEY');
    const apiSecret = str('LIVEKIT_API_SECRET');
    config.livekit = {
      wsUrl: lkUrl,
      apiUrl: str('LIVEKIT_API_URL', lkUrl.replace(/^ws(s?):/, 'http$1:')),
      apiKey,
      apiSecret,
    };
  }

  if (errors.length) {
    throw new Error(`Invalid central server configuration:\n  - ${errors.join('\n  - ')}\n(see .env.example)`);
  }
  return config;
}

function list(v: string): string[] {
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}
