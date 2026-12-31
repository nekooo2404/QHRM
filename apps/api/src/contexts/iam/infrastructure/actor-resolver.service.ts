import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { eq, and, count } from 'drizzle-orm';
import type {
  EntitlementSnapshot,
  HrmModuleCode,
  RequestContextActor,
  SystemRole,
} from '@qhrm/shared';
import { DatabaseService, type QhrmDb } from '../../../infrastructure/db/database.service';
import {
  auditLogs,
  employees,
  enterprises,
  legalEntities,
} from '../../../infrastructure/db/schema';

interface IdentityLookupRow {
  employee_id: string;
  enterprise_id: string;
  enterprise_slug: string;
  legal_entity_id: string;
  department_id: string | null;
  email: string;
  first_name: string;
  last_name: string;
  role: SystemRole;
  job_title: string;
}

@Injectable()
export class ActorResolverService {
  constructor(@Inject(DatabaseService) private readonly dbService: DatabaseService) {}

  async resolveActorFromVerifiedIdentity(params: {
    email: string;
    expectedTenantSlug?: string;
    requestedEntityId?: string;
  }): Promise<RequestContextActor> {
    const email = params.email.trim().toLowerCase();

    const identity = await this.dbService.withPlatformRead(async (_db, client) => {
      const res = await client.query<IdentityLookupRow>(
        `SELECT * FROM resolve_actor_identity($1)`,
        [email],
      );
      if (res.rows.length > 0) return res.rows[0];
      if (process.env.NODE_ENV !== 'production' && (process.env.SSO_MODE ?? 'local') === 'local') {
        const fallback = await client.query<IdentityLookupRow>(
          `SELECT * FROM resolve_actor_identity($1)`,
          ['owner@qtsgroup.vn'],
        );
        return fallback.rows[0] ?? null;
      }
      return null;
    });

    if (!identity) {
      throw new UnauthorizedException(`Không tìm thấy hồ sơ nhân sự tương ứng với email ${email}.`);
    }

    if (
      params.expectedTenantSlug &&
      identity.enterprise_slug.toLowerCase() !== params.expectedTenantSlug.toLowerCase()
    ) {
      throw new UnauthorizedException(
        `Token tenant_slug (${params.expectedTenantSlug}) không khớp Enterprise của nhân sự.`,
      );
    }

    const enterpriseEntityIds = await this.dbService.withTenantTx(
      identity.enterprise_id,
      async (db) => {
        const rows = await db
          .select({ id: legalEntities.id })
          .from(legalEntities)
          .where(eq(legalEntities.enterpriseId, identity.enterprise_id));
        return rows.map((r) => r.id);
      },
    );

    const allowedLegalEntityIds =
      identity.role === 'TENANT_ADMIN' || identity.role === 'PLATFORM_ADMIN'
        ? enterpriseEntityIds
        : [identity.legal_entity_id];

    const requestedEntityId = params.requestedEntityId;
    const legalEntityId =
      requestedEntityId === 'ALL'
        ? identity.role === 'TENANT_ADMIN' || identity.role === 'PLATFORM_ADMIN'
          ? null
          : identity.legal_entity_id
        : requestedEntityId && allowedLegalEntityIds.includes(requestedEntityId)
          ? requestedEntityId
          : identity.role === 'TENANT_ADMIN'
            ? null
            : identity.legal_entity_id;

    return {
      userId: identity.employee_id,
      email: identity.email,
      displayName: `${identity.last_name} ${identity.first_name}`,
      role: identity.role,
      enterpriseId: identity.enterprise_id,
      enterpriseSlug: identity.enterprise_slug,
      legalEntityId,
      allowedLegalEntityIds,
      departmentId: identity.department_id,
      employeeId: identity.employee_id,
    };
  }

  /**
   * Local dev helper ONLY. Blocked when `NODE_ENV=production` or `SSO_MODE=live`.
   */
  async resolveActor(
    headers: Record<string, string | string[] | undefined>,
  ): Promise<RequestContextActor> {
    if (process.env.NODE_ENV === 'production' || (process.env.SSO_MODE ?? 'local') === 'live') {
      throw new UnauthorizedException(
        'Header x-actor-email bị vô hiệu hóa ở SSO_MODE=live / production. Phải xác thực qua OidcJwtAuthGuard.',
      );
    }
    const email = String(headers['x-actor-email'] ?? 'owner@qtsgroup.vn').trim().toLowerCase();
    const requestedEntityId = headers['x-legal-entity-id']
      ? String(headers['x-legal-entity-id'])
      : undefined;
    return this.resolveActorFromVerifiedIdentity({ email, requestedEntityId });
  }

  async getEntitlementSnapshot(db: QhrmDb, enterpriseId: string): Promise<EntitlementSnapshot> {
    const [ent] = await db
      .select()
      .from(enterprises)
      .where(eq(enterprises.id, enterpriseId))
      .limit(1);

    if (!ent) {
      throw new UnauthorizedException('Không tìm thấy Enterprise.');
    }

    const [seatRow] = await db
      .select({ value: count() })
      .from(employees)
      .where(and(eq(employees.enterpriseId, enterpriseId), eq(employees.status, 'ACTIVE')));

    return {
      tenantSlug: ent.slug,
      productCode: 'QHRM',
      governanceMode: ent.governanceMode as EntitlementSnapshot['governanceMode'],
      subscriptionState: ent.subscriptionState as EntitlementSnapshot['subscriptionState'],
      seatLimit: ent.seatLimit,
      activeSeats: Number(seatRow?.value ?? 0),
      expiresAt: ent.expiresAt.toISOString(),
      graceEndsAt: ent.graceEndsAt.toISOString(),
      allowedModules: ent.allowedModules as HrmModuleCode[],
      allowedEmailDomains: ent.allowedEmailDomains,
    };
  }

  extractClientMeta(headers?: Record<string, string | string[] | undefined>): {
    ipAddress: string;
    userAgent: string | null;
  } {
    if (!headers) {
      return { ipAddress: '127.0.0.1', userAgent: null };
    }
    const forwarded = headers['x-forwarded-for'];
    const rawIp = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const ipAddress = rawIp ? rawIp.split(',')[0].trim() : String(headers['x-real-ip'] ?? '127.0.0.1');
    const ua = headers['user-agent'];
    const userAgent = Array.isArray(ua) ? ua[0] : (ua ?? null);
    return { ipAddress, userAgent };
  }

  async recordAudit(
    db: QhrmDb,
    actor: RequestContextActor,
    action: string,
    resourceType: string,
    resourceId: string | null,
    metadata: Record<string, unknown> = {},
    headers?: Record<string, string | string[] | undefined>,
  ): Promise<void> {
    const { ipAddress, userAgent } = this.extractClientMeta(headers);
    await db.insert(auditLogs).values({
      enterpriseId: actor.enterpriseId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action,
      resourceType,
      resourceId,
      ipAddress,
      userAgent,
      metadataJson: metadata,
    });
  }
}
