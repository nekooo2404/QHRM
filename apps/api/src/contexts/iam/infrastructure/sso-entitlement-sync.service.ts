import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { EntitlementSnapshot } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { enterprises } from '../../../infrastructure/db/schema';
import { SSO_INTEGRATION_PORT, type SsoIntegrationPort } from '../application/sso-integration.port';

/**
 * Synchronizes Enterprise Entitlement Ceiling snapshots from Enterprise SSO Control Plane
 * into PostgreSQL `enterprises` so plan renewals, seat upgrades, Grace Period transitions,
 * and module changes propagate automatically in production (`SSO_MODE=live`).
 */
@Injectable()
export class SsoEntitlementSyncService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private syncing = false;

  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(SSO_INTEGRATION_PORT) private readonly ssoPort: SsoIntegrationPort,
  ) {}

  onModuleInit(): void {
    if (process.env.ENABLE_BACKGROUND_WORKERS === 'false') return;
    if (this.ssoPort.mode !== 'live') return;

    this.timer = setInterval(() => {
      this.syncAllEnterprises().catch((err) => {
        console.error('SSO Entitlement sync cycle error:', err);
      });
    }, 5 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async syncEnterpriseById(enterpriseId: string, tenantSlug: string): Promise<EntitlementSnapshot> {
    const productCode = process.env.SSO_PRODUCT_CODE ?? 'QHRM';
    const snapshot = await this.ssoPort.fetchEntitlementSnapshot(tenantSlug, productCode);

    await this.dbService.withPlatformRead(async (db) => {
      await db
        .update(enterprises)
        .set({
          governanceMode: snapshot.governanceMode,
          subscriptionState: snapshot.subscriptionState,
          seatLimit: snapshot.seatLimit,
          expiresAt: new Date(snapshot.expiresAt),
          graceEndsAt: new Date(snapshot.graceEndsAt),
          allowedModules: snapshot.allowedModules,
          allowedEmailDomains: snapshot.allowedEmailDomains,
        })
        .where(eq(enterprises.id, enterpriseId));
    });

    return snapshot;
  }

  async syncAllEnterprises(): Promise<number> {
    if (this.syncing) return 0;
    this.syncing = true;
    let count = 0;

    try {
      const ents = await this.dbService.withPlatformRead(async (db) =>
        db.select({ id: enterprises.id, slug: enterprises.slug }).from(enterprises),
      );
      for (const ent of ents) {
        try {
          await this.syncEnterpriseById(ent.id, ent.slug);
          count += 1;
        } catch (err) {
          console.error(`Entitlement sync failed for ${ent.slug}:`, err);
        }
      }
    } finally {
      this.syncing = false;
    }
    return count;
  }
}
