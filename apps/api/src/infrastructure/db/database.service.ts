import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema';
import { tenantContext } from '../../shared/tenant-context';
import { requireEnvInProduction } from '../../shared/env-guard';

export type QhrmDb = NodePgDatabase<typeof schema>;

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: Pool;

  constructor(@Optional() @Inject('QHRM_DATABASE_URL') connectionString?: string) {
    this.pool = new Pool({
      connectionString:
        connectionString ??
        requireEnvInProduction(
          'DATABASE_URL',
          'postgres://qhrm_app:qhrm_app_password@localhost:5439/qhrm',
        ),
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }

  /**
   * Executes a callback inside a PostgreSQL transaction bound to the non-superuser
   * `qhrm_app` role with `SET LOCAL app.current_enterprise_id = $1`.
   * PostgreSQL Row-Level Security physically enforces Enterprise isolation on all 19 tenant tables.
   */
  async withTenantTx<T>(
    enterpriseId: string,
    fn: (db: QhrmDb, client: PoolClient) => Promise<T>,
  ): Promise<T> {
    if (!enterpriseId) {
      throw new Error('withTenantTx requires a valid enterpriseId.');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_enterprise_id', $1, true)`, [enterpriseId]);
      const db = drizzle(client, { schema });
      const result = await tenantContext.run(
        { enterpriseId, enterpriseSlug: '', legalEntityId: null },
        () => fn(db, client),
      );
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Narrow platform-scope read helper for `enterprises` and SECURITY DEFINER
   * identity lookup (`resolve_actor_identity`). All 19 RLS-protected tenant tables
   * return 0 rows in this scope because `app.current_enterprise_id` is unset.
   */
  async withPlatformRead<T>(fn: (db: QhrmDb, client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      const db = drizzle(client, { schema });
      return await fn(db, client);
    } finally {
      client.release();
    }
  }

  async healthCheck(): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('SELECT 1');
      return true;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
