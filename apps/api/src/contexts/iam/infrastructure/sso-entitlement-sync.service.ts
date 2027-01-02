import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { EntitlementSnapshot } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { employees, enterprises } from '../../../infrastructure/db/schema';
import { SSO_INTEGRATION_PORT, type SsoIntegrationPort } from '../application/sso-integration.port';
import {
  LiveSsoAdapter,
  type SsoOwnershipSnapshot,
} from './sso-adapters';

/**
 * Synchronizes Enterprise Entitlement Ceiling & Company Owner / App Admin ownership
 * from QTS SSO Control Plane into PostgreSQL `enterprises` + `employees`:
 * - Instant push via `POST /api/v1/internal/sso/entitlements-push` (ADR-0005 Q9/Q11)
 * - 5-minute background reconciliation loop as network safety net
 * - Preserves full historical HR/payroll data when Company Owner hands over to a successor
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

  async applyEntitlementAndOwnership(
    enterpriseId: string,
    snapshot: EntitlementSnapshot,
    ownership?: SsoOwnershipSnapshot,
  ): Promise<EntitlementSnapshot> {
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

    if (ownership && (ownership.companyOwnerEmail || ownership.appAdminEmails.length > 0)) {
      const authoritativeAdmins = new Set<string>(ownership.appAdminEmails.map((e) => e.toLowerCase()));
      if (ownership.companyOwnerEmail) {
        authoritativeAdmins.add(ownership.companyOwnerEmail.toLowerCase());
      }

      await this.dbService.withTenantTx(enterpriseId, async (db) => {
        const tenantEmps = await db.select().from(employees);
        for (const emp of tenantEmps) {
          const emailLower = emp.email.trim().toLowerCase();
          const shouldBeTenantAdmin = authoritativeAdmins.has(emailLower);

          if (shouldBeTenantAdmin && (emp.role !== 'TENANT_ADMIN' || emp.status !== 'ACTIVE')) {
            await db
              .update(employees)
              .set({
                role: 'TENANT_ADMIN',
                status: 'ACTIVE',
                ...(ownership.companyOwnerEmail === emailLower && ownership.companyOwnerSubject && !emp.ssoSubject
                  ? { ssoSubject: ownership.companyOwnerSubject }
                  : {}),
                updatedAt: new Date(),
              })
              .where(and(eq(employees.id, emp.id), eq(employees.enterpriseId, enterpriseId)));
          } else if (!shouldBeTenantAdmin && emp.role === 'TENANT_ADMIN') {
            // ADR-0005 Q11: Former Company Owner / revoked App Admin loses TENANT_ADMIN
            // immediately while keeping all historical HR, attendance & payroll records intact.
            await db
              .update(employees)
              .set({
                role: 'EMPLOYEE',
                updatedAt: new Date(),
              })
              .where(and(eq(employees.id, emp.id), eq(employees.enterpriseId, enterpriseId)));
          }
        }
      });
    }

    return snapshot;
  }

  async syncEnterpriseById(enterpriseId: string, tenantSlug: string): Promise<EntitlementSnapshot> {
    const productCode = (process.env.SSO_PRODUCT_CODE ?? 'hrm').trim().toLowerCase();
    if (this.ssoPort instanceof LiveSsoAdapter) {
      const parsed = await this.ssoPort.fetchFullSiloSnapshot(tenantSlug, productCode);
      return this.applyEntitlementAndOwnership(enterpriseId, parsed.entitlement, parsed.ownership);
    }
    const snapshot = await this.ssoPort.fetchEntitlementSnapshot(tenantSlug, productCode);
    return this.applyEntitlementAndOwnership(enterpriseId, snapshot);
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
