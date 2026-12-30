import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/infrastructure/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url:
      process.env.DATABASE_ADMIN_URL ??
      'postgres://qhrm_admin:qhrm_admin_password@localhost:5439/qhrm',
  },
});
