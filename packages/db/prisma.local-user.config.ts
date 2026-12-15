import { defineConfig } from 'prisma/config';

// Dev-time only (migrations against a scratch user DB). At runtime the desktop
// app applies these migrations to each profile's own SQLite file.
export default defineConfig({
  schema: 'prisma/local-user/schema.prisma',
  migrations: { path: 'prisma/local-user/migrations' },
  datasource: { url: process.env.USER_DATABASE_URL ?? 'file:./dev-user.db' },
});
