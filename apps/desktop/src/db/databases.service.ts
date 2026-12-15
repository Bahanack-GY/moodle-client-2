import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import Database from 'better-sqlite3';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient as MasterClient } from '@mc/db/local-master';
import { PrismaClient as UserClient } from '@mc/db/local-user';
import { LOCAL_OPTIONS, type LocalOptions } from '../config.ts';
import { migrate } from './migrator.ts';

export type { MasterClient, UserClient };

const require = createRequire(import.meta.url);
const migrationsRoot = path.join(path.dirname(require.resolve('@mc/db/package.json')), 'prisma');

/**
 * Owns every SQLite file of the desktop: the master registry and one DB per
 * local profile (devices are shared). Files are migrated when opened.
 */
@Injectable()
export class Databases implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(Databases.name);
  master!: MasterClient;
  private readonly profiles = new Map<string, Promise<UserClient>>();
  private readonly profilesDir: string;

  constructor(@Inject(LOCAL_OPTIONS) private readonly opts: LocalOptions) {
    this.profilesDir = path.join(opts.dataDir, 'profiles');
  }

  async onModuleInit(): Promise<void> {
    mkdirSync(this.profilesDir, { recursive: true });
    this.master = await this.open(path.join(this.opts.dataDir, 'master.db'), 'local-master', MasterClient);
  }

  async onModuleDestroy(): Promise<void> {
    for (const id of [...this.profiles.keys()]) await this.closeProfile(id);
    await this.master?.$disconnect();
  }

  /** The DB of a profile, opened (and migrated) on first use. */
  forProfile(profileId: string): Promise<UserClient> {
    let p = this.profiles.get(profileId);
    if (!p) {
      p = this.master.profile.findUnique({ where: { id: profileId } }).then((profile) => {
        if (!profile) throw new Error(`Unknown profile ${profileId}`);
        return this.open(this.profilePath(profile.dbFile), 'local-user', UserClient);
      });
      p.catch(() => this.profiles.delete(profileId));
      this.profiles.set(profileId, p);
    }
    return p;
  }

  async closeProfile(profileId: string): Promise<void> {
    const p = this.profiles.get(profileId);
    this.profiles.delete(profileId);
    if (p) await (await p.catch(() => null))?.$disconnect();
  }

  /** Delete a profile's DB files (after closeProfile). */
  deleteProfileFiles(dbFile: string): void {
    const file = this.profilePath(dbFile);
    for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) rmSync(f, { force: true });
  }

  profilePath(dbFile: string): string {
    if (!/^[\w-]+\.db$/.test(dbFile)) throw new Error('Invalid profile DB file name');
    return path.join(this.profilesDir, dbFile);
  }

  filesDir(profileId: string): string {
    if (!/^[\w-]+$/.test(profileId)) throw new Error('Invalid profile id');
    return path.join(this.opts.dataDir, 'files', profileId);
  }

  private async open<C extends { $connect(): Promise<void> }>(
    file: string,
    schema: 'local-master' | 'local-user',
    Client: new (o: { adapter: PrismaBetterSqlite3 }) => C,
  ): Promise<C> {
    const raw = new Database(file);
    try {
      raw.pragma('journal_mode = WAL'); // persistent; readers don't block the sync writer
      const applied = migrate(raw, path.join(migrationsRoot, schema, 'migrations'));
      if (applied.length) this.log.log(`${path.basename(file)}: applied ${applied.join(', ')}`);
    } finally {
      raw.close();
    }
    // The adapter strips a leading "file:" and opens the rest as an OS path, so
    // a file:/// URL would break on Windows ("///C:/..."). Pass the plain path.
    const client = new Client({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
    await client.$connect();
    return client;
  }
}
