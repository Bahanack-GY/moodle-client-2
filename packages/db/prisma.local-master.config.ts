import { defineConfig } from 'prisma/config';

// Dev-time only (migrations). At runtime the desktop app opens
// <LOCAL_DATA_DIR>/master.db itself through a libSQL driver adapter.
export default defineConfig({
  schema: 'prisma/local-master/schema.prisma',
  migrations: { path: 'prisma/local-master/migrations' },
  datasource: { url: process.env.MASTER_DATABASE_URL ?? 'file:./dev-master.db' },
});
