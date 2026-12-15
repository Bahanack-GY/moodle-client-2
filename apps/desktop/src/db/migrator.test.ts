import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { migrate } from './migrator.ts';

const require = createRequire(import.meta.url);
const dbPkgDir = path.dirname(require.resolve('@mc/db/package.json'));

function withTempDb(fn: (db: Database.Database, dir: string) => void) {
  const dir = mkdtempSync(path.join(tmpdir(), 'mc-migrator-'));
  const db = new Database(path.join(dir, 'test.db'));
  try {
    fn(db, dir);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true }); // works on Windows: close() releases the file
  }
}

const tables = (db: Database.Database) =>
  db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all() as string[];

for (const schema of ['local-master', 'local-user']) {
  test(`applies the real ${schema} migrations, then is a no-op on re-run`, () => {
    withTempDb((db) => {
      const dir = path.join(dbPkgDir, 'prisma', schema, 'migrations');
      assert.ok(migrate(db, dir).length >= 1);
      assert.ok(tables(db).includes(schema === 'local-master' ? 'Profile' : 'Course'), tables(db).join(','));
      assert.deepEqual(migrate(db, dir), []);
      assert.equal(db.pragma('foreign_keys', { simple: true }), 1, 'foreign keys re-enabled');
    });
  });
}

test('a failing migration is rolled back and not recorded; earlier ones stay', () => {
  withTempDb((db, dir) => {
    const migrations = path.join(dir, 'migrations');
    mkdirSync(path.join(migrations, '0001_ok'), { recursive: true });
    mkdirSync(path.join(migrations, '0002_broken'), { recursive: true });
    writeFileSync(path.join(migrations, '0001_ok', 'migration.sql'), 'CREATE TABLE "T" ("id" TEXT);\n');
    writeFileSync(path.join(migrations, '0002_broken', 'migration.sql'), 'CREATE TABLE "U" ("id" TEXT);\nTHIS IS NOT SQL;\n');
    assert.throws(() => migrate(db, migrations), /0002_broken/);
    assert.deepEqual(db.prepare('SELECT name FROM _mc_migrations').pluck().all(), ['0001_ok']);
    assert.ok(!tables(db).includes('U'), 'partial migration leaked table U');
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1, 'foreign keys re-enabled after failure');
  });
});

test('a migration leaving foreign-key violations is rejected', () => {
  withTempDb((db, dir) => {
    const migrations = path.join(dir, 'migrations');
    mkdirSync(path.join(migrations, '0001_fk'), { recursive: true });
    writeFileSync(
      path.join(migrations, '0001_fk', 'migration.sql'),
      'CREATE TABLE "P" ("id" TEXT PRIMARY KEY);\nCREATE TABLE "C" ("id" TEXT, "pid" TEXT REFERENCES "P"("id"));\nINSERT INTO "C" VALUES (\'c1\', \'missing\');\n',
    );
    assert.throws(() => migrate(db, migrations), /foreign key violation/);
    assert.ok(!tables(db).includes('C'));
  });
});
