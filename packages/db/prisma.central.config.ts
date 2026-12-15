import { defineConfig } from 'prisma/config';

// Prisma 7 does not load .env by itself. Use the monorepo root .env if present.
try {
  process.loadEnvFile('../../.env');
} catch {
  // no .env: fine for `generate`/`validate`; `migrate` needs DATABASE_URL set.
}

export default defineConfig({
  schema: 'prisma/central/schema.prisma',
  migrations: { path: 'prisma/central/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
