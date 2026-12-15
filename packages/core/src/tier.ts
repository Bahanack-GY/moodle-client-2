/**
 * Which deployment a shared module is running in. Shared modules must never
 * branch on environment variables to find this out — the host app declares it
 * explicitly when it mounts the module (see HealthModule.forRoot).
 */
export type Tier = 'central' | 'local';

/** DI token for the current tier. */
export const TIER = Symbol('MC_TIER');
