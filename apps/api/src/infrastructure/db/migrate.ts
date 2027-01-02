import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { Pool } from 'pg';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const MIGRATIONS_DIR = resolve(__dirname, '../../../drizzle');

export interface MigrationExecutionReport {
  applied: string[];
  skipped: string[];
  totalVersionedFiles: number;
}

/**
 * Versioned SQL Migration Runner (Drizzle-compatible `drizzle/` directory + checksum journal).
 * Runs each SQL migration inside its own transaction and rejects modified historical migrations.
 */
export async function runMigrations(
  adminConnectionString?: string,
): Promise<MigrationExecutionReport> {
  const pool = new Pool({
    connectionString:
      adminConnectionString ??
      process.env.DATABASE_ADMIN_URL ??
      'postgres://qhrm_admin:qhrm_admin_password@localhost:5439/qhrm',
  });

  const applied: string[] = [];
  const skipped: string[] = [];
  const MIGRATION_ADVISORY_LOCK_KEY = 84729104;
  const lockClient = await pool.connect();

  try {
    // Serialize concurrent migration runs across replicas with a PostgreSQL advisory lock
    await lockClient.query(`SELECT pg_advisory_lock($1)`, [MIGRATION_ADVISORY_LOCK_KEY]);
    await lockClient.query(`
      CREATE TABLE IF NOT EXISTS public.__qhrm_migrations (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(255) NOT NULL UNIQUE,
        checksum VARCHAR(64) NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    const existingRes = await pool.query<{ filename: string; checksum: string }>(
      `SELECT filename, checksum FROM public.__qhrm_migrations`,
    );
    const existingMap = new Map(existingRes.rows.map((r) => [r.filename, r.checksum]));

    for (const filename of files) {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, filename), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');

      const recordedChecksum = existingMap.get(filename);
      if (recordedChecksum) {
        if (recordedChecksum !== checksum) {
          throw new Error(
            `Migration checksum mismatch for ${filename}! Historical migrations are immutable — create a new versioned migration file instead.`,
          );
        }
        skipped.push(filename);
        continue;
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query(
          `INSERT INTO public.__qhrm_migrations (filename, checksum) VALUES ($1, $2)`,
          [filename, checksum],
        );
        await client.query('COMMIT');
        applied.push(filename);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    console.log(
      `✅ Versioned migrations complete: ${applied.length} applied (${applied.join(', ') || 'none'}), ${skipped.length} already up-to-date.`,
    );
    return { applied, skipped, totalVersionedFiles: files.length };
  } finally {
    await lockClient.query(`SELECT pg_advisory_unlock($1)`, [MIGRATION_ADVISORY_LOCK_KEY]).catch(() => undefined);
    lockClient.release();
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations().catch((err) => {
    console.error('❌ Versioned migration failed:', err);
    process.exit(1);
  });
}
