import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';

/**
 * Applies Prisma-generated migration folders (<dir>/<timestamp>_<name>/migration.sql)
 * to a local SQLite database at runtime. The Prisma CLI is a dev tool and is
 * not shipped with the desktop app, so we replay the same SQL ourselves.
 *
 * - Each migration runs in one transaction with its bookkeeping row: a crash
 *   mid-upgrade leaves the DB at the previous version, never half-migrated.
 * - Like `prisma migrate`, foreign keys are disabled while migrating (SQLite
 *   table redefinitions need it; the pragma is a no-op inside a transaction,
 *   so it is set outside) and `foreign_key_check` must pass before commit.
 */
export function migrate(db: Database.Database, migrationsDir: string): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS _mc_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);

  const applied = new Set(db.prepare('SELECT name FROM _mc_migrations').pluck().all() as string[]);
  const pending = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !applied.has(e.name))
    .map((e) => e.name)
    .sort(); // Prisma folder names start with a sortable UTC timestamp

  const record = db.prepare('INSERT INTO _mc_migrations (name, applied_at) VALUES (?, ?)');
  db.pragma('foreign_keys = OFF');
  try {
    for (const name of pending) {
      const sql = readFileSync(path.join(migrationsDir, name, 'migration.sql'), 'utf8');
      const apply = db.transaction(() => {
        db.exec(sql);
        const violations = db.pragma('foreign_key_check') as unknown[];
        if (violations.length) throw new Error(`${violations.length} foreign key violation(s)`);
        record.run(name, new Date().toISOString());
      });
      try {
        apply();
      } catch (err) {
        throw new Error(`Migration ${name} failed: ${(err as Error).message}`, { cause: err });
      }
    }
  } finally {
    db.pragma('foreign_keys = ON');
  }
  return pending;
}
