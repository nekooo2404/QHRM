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
  departments,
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

function getConfiguredOwnerEmails(): Set<string> {
  const raw = process.env.QHRM_COMPANY_OWNER_EMAILS ?? '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

@Injectable()
export class ActorResolverService {
  constructor(@Inject(DatabaseService) private readonly dbService: DatabaseService) {}

  /**
   * Ensures a verified Company Owner (via SSO owner claim or `QHRM_COMPANY_OWNER_EMAILS`)
   * ALWAYS has an ACTIVE `TENANT_ADMIN` employee profile inside their Enterprise so they
   * can never be locked out of QHRM.
   */
  private async ensureCompanyOwnerIdentity(params: {
    email: string;
    expectedTenantSlug?: string;
    displayName?: string;
    firstName?: string;
    lastName?: string;
  }): Promise<IdentityLookupRow | null> {
    const enterprise = await this.dbService.withPlatformRead(async (db) => {
      if (params.expectedTenantSlug) {
        const [matched] = await db
          .select()
          .from(enterprises)
          .where(eq(enterprises.slug, params.expectedTenantSlug.toLowerCase()))
          .limit(1);
        if (matched) return matched;
      }
      const [first] = await db.select().from(enterprises).limit(1);
      return first ?? null;
    });

    if (!enterprise) return null;

    return this.dbService.withTenantTx(enterprise.id, async (db) => {
      const [existing] = await db
        .select()
        .from(employees)
        .where(and(eq(employees.enterpriseId, enterprise.id), eq(employees.email, params.email)))
        .limit(1);

      if (existing) {
        if (existing.role !== 'TENANT_ADMIN' || existing.status !== 'ACTIVE') {
          await db
            .update(employees)
            .set({ role: 'TENANT_ADMIN', status: 'ACTIVE', updatedAt: new Date() })
            .where(eq(employees.id, existing.id));
        }
        return {
          employee_id: existing.id,
          enterprise_id: enterprise.id,
          enterprise_slug: enterprise.slug,
          legal_entity_id: existing.legalEntityId,
          department_id: existing.departmentId,
          email: existing.email,
          first_name: existing.firstName,
          last_name: existing.lastName,
          role: 'TENANT_ADMIN' as SystemRole,
          job_title: existing.jobTitle,
        };
      }

      // Auto-provision verified Company Owner into the Enterprise's default Legal Entity
      const [defaultLe] = await db
        .select()
        .from(legalEntities)
        .where(eq(legalEntities.enterpriseId, enterprise.id))
        .limit(1);

      if (!defaultLe) return null;

      const [defaultDept] = await db
        .select()
        .from(departments)
        .where(eq(departments.legalEntityId, defaultLe.id))
        .limit(1);

      const parts = (params.displayName ?? '').trim().split(/\s+/).filter(Boolean);
      const firstName = params.firstName || (parts.length > 0 ? parts[parts.length - 1] : 'Owner');
      const lastName =
        params.lastName || (parts.length > 1 ? parts.slice(0, -1).join(' ') : enterprise.name);

      const codeSuffix = params.email.split('@')[0].replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8) || 'OWNER';
      const [created] = await db
        .insert(employees)
        .values({
          enterpriseId: enterprise.id,
          legalEntityId: defaultLe.id,
          departmentId: defaultDept?.id ?? null,
          employeeCode: `OWNER-${codeSuffix}`,
          email: params.email,
          firstName,
          lastName,
          jobTitle: 'Chủ doanh nghiệp',
          role: 'TENANT_ADMIN',
          status: 'ACTIVE',
          hireDate: new Date().toISOString().slice(0, 10),
          dependentsCount: 0,
          nationalId: '000000000000',
          phone: '0900000000',
          sourceVersion: 1,
        })
        .returning();

      return {
        employee_id: created.id,
        enterprise_id: enterprise.id,
        enterprise_slug: enterprise.slug,
        legal_entity_id: created.legalEntityId,
        department_id: created.departmentId,
        email: created.email,
        first_name: created.firstName,
        last_name: created.lastName,
        role: 'TENANT_ADMIN' as SystemRole,
        job_title: created.jobTitle,
      };
    });
  }

  async resolveActorFromVerifiedIdentity(params: {
    email: string;
    displayName?: string;
    firstName?: string;
    lastName?: string;
    expectedTenantSlug?: string;
    isCompanyOwner?: boolean;
    requestedEntityId?: string;
  }): Promise<RequestContextActor> {
    const email = params.email.trim().toLowerCase();
    const guaranteedOwner = Boolean(params.isCompanyOwner) || getConfiguredOwnerEmails().has(email);

    let identity = await this.dbService.withPlatformRead(async (_db, client) => {
      const res = await client.query<IdentityLookupRow>(
        `SELECT * FROM resolve_actor_identity($1)`,
        [email],
      );
      return res.rows[0] ?? null;
    });

    if (guaranteedOwner && (!identity || identity.role !== 'TENANT_ADMIN')) {
      const healed = await this.ensureCompanyOwnerIdentity({
        email,
        expectedTenantSlug: params.expectedTenantSlug,
        displayName: params.displayName,
        firstName: params.firstName,
        lastName: params.lastName,
      });
      if (healed) {
        identity = healed;
      }
    }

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
    const rawEmail = headers['x-actor-email'];
    const email = (Array.isArray(rawEmail) ? rawEmail[0] : rawEmail)?.trim().toLowerCase();
    if (!email) {
      throw new UnauthorizedException('Thiếu thông tin định danh người dùng (x-actor-email).');
    }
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
