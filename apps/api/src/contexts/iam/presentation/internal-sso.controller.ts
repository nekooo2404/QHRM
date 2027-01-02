import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { VaultKmsService } from '../../../infrastructure/storage/vault-kms.service';
import {
  departments,
  employees,
  enterprises,
  legalEntities,
  statutoryPolicies,
} from '../../../infrastructure/db/schema';
import { Public } from '../infrastructure/oidc-jwt-auth.guard';
import { verifyHrmSignature } from '../domain/sso-hmac';
import { mapSiloSnapshotToEntitlement } from '../infrastructure/sso-adapters';
import { SsoEntitlementSyncService } from '../infrastructure/sso-entitlement-sync.service';
import { validateWithZod } from '../../../shared/zod-validation.pipe';

const MAX_CLOCK_SKEW_SECONDS = 300;

const identityLinkSchema = z.object({
  userId: z.string().uuid(),
  issuer: z.string().min(4),
  subject: z.string().min(2).max(128),
  tenantSlug: z.string().trim().min(1).max(64),
});

const tenantProvisionSchema = z.object({
  tenantId: z.string().uuid().optional(),
  tenantSlug: z.string().trim().min(1).max(64),
  displayName: z.string().trim().min(1).max(200),
  taxCode: z.string().trim().max(32).optional(),
  oidcIssuerUrl: z.string().url(),
  oidcClientId: z.string().trim().min(2).max(128),
  oidcClientSecret: z.string().min(8).optional(),
  oidcJwksUrl: z.string().url().optional(),
  hmacSecret: z.string().min(16).optional(),
  allowedModules: z.array(z.string()).optional(),
  allowedEmailDomains: z.array(z.string()).optional(),
  seatLimit: z.coerce.number().int().positive().optional(),
  companyOwner: z
    .object({
      email: z.string().email(),
      firstName: z.string().min(1),
      lastName: z.string().min(1),
      employeeCode: z.string().min(2).max(48).optional(),
      ssoSubject: z.string().min(2).max(128).optional(),
    })
    .optional(),
});

/**
 * Internal SSO Control-Plane & Web BFF Endpoints (ADR-0005):
 * - Speaks the exact canonical HMAC + `X-HRM-Timestamp` contract of `QSystemHrmHttpGateway.java`
 *   (`/registry/entitlements`, `/api/v1/internal/sso/hrm-employees`, `/identity-links`, `/entitlements-push`)
 * - Exposes Zero-Touch Tenant Provisioning (`POST /api/v1/internal/sso/tenants/provision`)
 * - Exposes internal Web BFF multi-tenant OIDC config lookup (`GET /api/v1/internal/web/oidc-config`)
 */
@Controller()
export class InternalSsoController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(VaultKmsService) private readonly vaultKms: VaultKmsService,
    @Inject(SsoEntitlementSyncService) private readonly entitlementSync: SsoEntitlementSyncService,
  ) {}

  private verifyTimestampedCanonicalSignature(
    timestampHeader: string | undefined,
    signatureHeader: string | undefined,
    canonicalWithoutTimestamp: string,
    secret: string,
  ): void {
    const ts = Number(timestampHeader ?? '');
    if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > MAX_CLOCK_SKEW_SECONDS) {
      throw new UnauthorizedException('Invalid or expired X-HRM-Timestamp header.');
    }
    const canonical = `${timestampHeader}\n${canonicalWithoutTimestamp}`;
    if (!verifyHrmSignature(canonical, signatureHeader ?? '', secret)) {
      throw new UnauthorizedException('Invalid X-HRM-Signature.');
    }
  }

  private getExpectedInternalWebSecret(): string {
    const raw =
      process.env.INTERNAL_WEB_SECRET?.trim() ||
      process.env.SESSION_SECRET?.trim() ||
      (process.env.NODE_ENV === 'production' ? '' : 'qhrm-local-dev-internal-web-secret');
    if (!raw) {
      throw new UnauthorizedException('INTERNAL_WEB_SECRET / SESSION_SECRET is not configured.');
    }
    return createHash('sha256').update(`qhrm-internal-web:${raw}`).digest('hex');
  }

  private assertInternalWebSecret(provided: string | undefined): void {
    const expected = this.getExpectedInternalWebSecret();
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(provided ?? '', 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Invalid X-Internal-Web-Secret.');
    }
  }

  /**
   * 1. Silo Health Probe matching `QSystemHrmHttpGateway.probeSiloHealth()`
   */
  @Public()
  @Get('registry/entitlements')
  async siloHealthProbe(@Query('tenantSlug') tenantSlug?: string) {
    const ent = await this.dbService.withPlatformRead(async (db) => {
      if (tenantSlug) {
        const [matched] = await db
          .select()
          .from(enterprises)
          .where(eq(enterprises.slug, tenantSlug.trim().toLowerCase()))
          .limit(1);
        if (matched) return matched;
      }
      const [first] = await db.select().from(enterprises).limit(1);
      return first ?? null;
    });

    return {
      status: 'ok',
      service: 'qhrm',
      tenantSlug: ent?.slug ?? null,
      governanceMode: ent?.governanceMode ?? 'SINGLE_APP_OWNER',
      enabledModules: ent?.allowedModules ?? [],
      commercial: {
        commercialStatus: ent?.subscriptionState ?? 'ACTIVE',
        seatLimit: ent?.seatLimit ?? 0,
      },
    };
  }

  /**
   * 2. Employee Pull Endpoint matching `QSystemHrmHttpGateway.fetchEmployees()`
   */
  @Public()
  @Get('api/v1/internal/sso/hrm-employees')
  async pullEmployeesForSso(
    @Query('tenantSlug') tenantSlug: string | undefined,
    @Headers('x-hrm-timestamp') timestamp: string | undefined,
    @Headers('x-hrm-signature') signature: string | undefined,
  ) {
    const slug = tenantSlug?.trim().toLowerCase();
    if (!slug) {
      throw new BadRequestException('Missing tenantSlug query parameter.');
    }

    const enterprise = await this.dbService.withPlatformRead(async (db) => {
      const [row] = await db.select().from(enterprises).where(eq(enterprises.slug, slug)).limit(1);
      return row ?? null;
    });
    if (!enterprise) {
      throw new BadRequestException(`Unknown Enterprise slug: ${slug}`);
    }

    const secret = await this.vaultKms.getEnterpriseHmacSecret(enterprise.id);
    this.verifyTimestampedCanonicalSignature(
      timestamp,
      signature,
      `GET\n/api/v1/internal/sso/hrm-employees`,
      secret,
    );

    return this.dbService.withTenantTx(enterprise.id, async (db) => {
      const rows = await db.select().from(employees);
      return {
        tenantSlug: enterprise.slug,
        employees: rows.map((e) => ({
          userId: e.id,
          employeeCode: e.employeeCode,
          email: e.email,
          fullName: `${e.lastName} ${e.firstName}`.trim(),
          status: e.status,
          legalHold: false,
          sourceVersion: e.sourceVersion,
          ssoIssuer: enterprise.oidcIssuerUrl ?? null,
          ssoSubject: e.ssoSubject ?? null,
        })),
      };
    });
  }

  /**
   * 3. Identity Link Callback matching `QSystemHrmHttpGateway.notifyIdentityLink()`
   */
  @Public()
  @Post('api/v1/internal/sso/identity-links')
  @HttpCode(200)
  async receiveIdentityLink(
    @Headers('x-hrm-timestamp') timestamp: string | undefined,
    @Headers('x-hrm-signature') signature: string | undefined,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(identityLinkSchema, rawBody);
    const slug = body.tenantSlug.toLowerCase();

    const enterprise = await this.dbService.withPlatformRead(async (db) => {
      const [row] = await db.select().from(enterprises).where(eq(enterprises.slug, slug)).limit(1);
      return row ?? null;
    });
    if (!enterprise) {
      throw new BadRequestException(`Unknown Enterprise slug: ${slug}`);
    }

    const secret = await this.vaultKms.getEnterpriseHmacSecret(enterprise.id);
    const canonical = `POST\n/api/v1/internal/sso/identity-links\n${body.userId}|${body.issuer}|${body.subject}|${body.tenantSlug}`;
    this.verifyTimestampedCanonicalSignature(timestamp, signature, canonical, secret);

    await this.dbService.withTenantTx(enterprise.id, async (db) => {
      await db
        .update(employees)
        .set({ ssoSubject: body.subject, updatedAt: new Date() })
        .where(and(eq(employees.id, body.userId), eq(employees.enterpriseId, enterprise.id)));
    });

    return { linked: true, userId: body.userId, subject: body.subject };
  }

  /**
   * 4. Instant Entitlement & Company Owner Handoff Push matching `QSystemHrmHttpGateway.pushEntitlementSnapshot()`
   */
  @Public()
  @Post('api/v1/internal/sso/entitlements-push')
  @HttpCode(200)
  async receiveEntitlementPush(
    @Headers('x-hrm-timestamp') timestamp: string | undefined,
    @Headers('x-hrm-signature') signature: string | undefined,
    @Body() rawBody: Record<string, unknown>,
  ) {
    const slug = String(rawBody?.tenantSlug ?? '').trim().toLowerCase();
    const productCode = String(rawBody?.productCode ?? 'hrm').trim().toLowerCase();
    if (!slug) {
      throw new BadRequestException('Missing tenantSlug in entitlement push payload.');
    }

    const enterprise = await this.dbService.withPlatformRead(async (db) => {
      const [row] = await db.select().from(enterprises).where(eq(enterprises.slug, slug)).limit(1);
      return row ?? null;
    });
    if (!enterprise) {
      throw new BadRequestException(`Unknown Enterprise slug: ${slug}`);
    }

    const secret = await this.vaultKms.getEnterpriseHmacSecret(enterprise.id);
    const canonical = `POST\n/api/v1/internal/sso/entitlements-push\n${slug}|${productCode}`;
    this.verifyTimestampedCanonicalSignature(timestamp, signature, canonical, secret);

    const parsed = mapSiloSnapshotToEntitlement(rawBody, slug, productCode);
    const applied = await this.entitlementSync.applyEntitlementAndOwnership(
      enterprise.id,
      parsed.entitlement,
      parsed.ownership,
    );
    return { applied: true, entitlement: applied };
  }

  /**
   * 5. Zero-Touch Multi-Tenant Provisioning Webhook (ADR-0005 Q2):
   * Called by QTS SSO when Global Admin enables `hrm` for a new Enterprise.
   * Idempotently provisions Enterprise + Vault OIDC/HMAC secrets + Default Legal Entity +
   * Default Department + VN Statutory Policy + Company Owner (`TENANT_ADMIN`).
   */
  @Public()
  @Post('api/v1/internal/sso/tenants/provision')
  @HttpCode(200)
  async provisionTenantZeroTouch(
    @Headers('x-hrm-timestamp') timestamp: string | undefined,
    @Headers('x-hrm-signature') signature: string | undefined,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(tenantProvisionSchema, rawBody);
    const slug = body.tenantSlug.toLowerCase();

    const platformHmac =
      process.env.SSO_HMAC_SECRET?.trim() ||
      (process.env.NODE_ENV === 'production' ? '' : 'local-dev-per-tenant-hmac-secret');
    if (!platformHmac) {
      throw new UnauthorizedException('SSO_HMAC_SECRET is not configured.');
    }
    const canonical = `POST\n/api/v1/internal/sso/tenants/provision\n${slug}|${body.oidcClientId}`;
    this.verifyTimestampedCanonicalSignature(timestamp, signature, canonical, platformHmac);

    const issuer = body.oidcIssuerUrl.replace(/\/$/, '');
    const jwksUrl = body.oidcJwksUrl ?? `${issuer}/protocol/openid-connect/certs`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 365 * 86_400_000);
    const graceEndsAt = new Date(expiresAt.getTime() + 7 * 86_400_000);

    const enterprise = await this.dbService.withPlatformRead(async (db) => {
      const [existing] = await db
        .select()
        .from(enterprises)
        .where(eq(enterprises.slug, slug))
        .limit(1);

      if (existing) {
        const [updated] = await db
          .update(enterprises)
          .set({
            name: body.displayName,
            oidcIssuerUrl: issuer,
            oidcClientId: body.oidcClientId,
            oidcJwksUrl: jwksUrl,
            ...(body.allowedModules ? { allowedModules: body.allowedModules } : {}),
            ...(body.allowedEmailDomains ? { allowedEmailDomains: body.allowedEmailDomains } : {}),
            ...(body.seatLimit ? { seatLimit: body.seatLimit } : {}),
          })
          .where(eq(enterprises.id, existing.id))
          .returning();
        return updated;
      }

      const [created] = await db
        .insert(enterprises)
        .values({
          ...(body.tenantId ? { id: body.tenantId } : {}),
          slug,
          name: body.displayName,
          taxCode: body.taxCode ?? null,
          governanceMode: 'SINGLE_APP_OWNER',
          subscriptionState: 'ACTIVE',
          seatLimit: body.seatLimit ?? 250,
          expiresAt,
          graceEndsAt,
          allowedModules: body.allowedModules ?? ['CORE_HR', 'ATTENDANCE_LEAVE', 'PAYROLL', 'MULTI_ENTITY'],
          allowedEmailDomains: body.allowedEmailDomains ?? [],
          oidcIssuerUrl: issuer,
          oidcClientId: body.oidcClientId,
          oidcJwksUrl: jwksUrl,
        })
        .returning();
      return created;
    });

    // Store per-tenant OIDC client secret & HMAC secret strictly in HashiCorp Vault
    let oidcSecretRef = enterprise.oidcClientSecretRef;
    let hmacSecretRef = enterprise.hmacSecretRef;
    if (body.oidcClientSecret) {
      oidcSecretRef = await this.vaultKms.putEnterpriseOidcClientSecret(
        enterprise.id,
        body.oidcClientSecret,
      );
    }
    if (body.hmacSecret) {
      hmacSecretRef = await this.vaultKms.putEnterpriseHmacSecret(enterprise.id, body.hmacSecret);
    }
    if (oidcSecretRef !== enterprise.oidcClientSecretRef || hmacSecretRef !== enterprise.hmacSecretRef) {
      await this.dbService.withPlatformRead(async (db) => {
        await db
          .update(enterprises)
          .set({ oidcClientSecretRef: oidcSecretRef, hmacSecretRef })
          .where(eq(enterprises.id, enterprise.id));
      });
    }

    // Bootstrap default Legal Entity, Department, Statutory Policy, and Company Owner inside RLS tx
    await this.dbService.withTenantTx(enterprise.id, async (db) => {
      let [defaultLe] = await db.select().from(legalEntities).limit(1);
      if (!defaultLe) {
        [defaultLe] = await db
          .insert(legalEntities)
          .values({
            enterpriseId: enterprise.id,
            code: `${slug.toUpperCase().slice(0, 12)}-HQ`,
            name: body.displayName,
            taxCode: body.taxCode ?? '0100000000',
            regionCode: 'I',
            isDefault: true,
          })
          .returning();
      }

      let [defaultDept] = await db
        .select()
        .from(departments)
        .where(eq(departments.legalEntityId, defaultLe.id))
        .limit(1);
      if (!defaultDept) {
        [defaultDept] = await db
          .insert(departments)
          .values({
            enterpriseId: enterprise.id,
            legalEntityId: defaultLe.id,
            code: 'BOD',
            name: 'Ban Giám đốc',
          })
          .returning();
      }

      const [existingPolicy] = await db.select().from(statutoryPolicies).limit(1);
      if (!existingPolicy) {
        await db.insert(statutoryPolicies).values({
          enterpriseId: enterprise.id,
          effectiveFrom: '2026-01-01',
          baseSalaryCapVnd: 46_800_000,
          regionalMinWageVnd: 4_960_000,
          regionalMinWageZone1Vnd: 4_960_000,
          regionalMinWageZone2Vnd: 4_410_000,
          regionalMinWageZone3Vnd: 3_860_000,
          regionalMinWageZone4Vnd: 3_450_000,
          personalDeductionVnd: 11_000_000,
          dependentDeductionVnd: 4_400_000,
          employeeBhxhRate: '0.0800',
          employeeBhytRate: '0.0150',
          employeeBhtnRate: '0.0100',
          employerBhxhRate: '0.1750',
          employerBhytRate: '0.0300',
          employerBhtnRate: '0.0100',
          employerKpcdRate: '0.0200',
          taxBracketsJson: [
            { upToVnd: 5_000_000, rate: 0.05 },
            { upToVnd: 10_000_000, rate: 0.1 },
            { upToVnd: 18_000_000, rate: 0.15 },
            { upToVnd: 32_000_000, rate: 0.2 },
            { upToVnd: 52_000_000, rate: 0.25 },
            { upToVnd: 80_000_000, rate: 0.3 },
            { upToVnd: null, rate: 0.35 },
          ],
          notes: 'Chính sách mặc định chuẩn VN (Nghị định 74/2024/NĐ-CP & TT 111/2013/TT-BTC)',
        });
      }

      if (body.companyOwner) {
        const ownerEmail = body.companyOwner.email.trim().toLowerCase();
        const [existingOwner] = await db
          .select()
          .from(employees)
          .where(and(eq(employees.enterpriseId, enterprise.id), eq(employees.email, ownerEmail)))
          .limit(1);
        if (existingOwner) {
          await db
            .update(employees)
            .set({
              role: 'TENANT_ADMIN',
              status: 'ACTIVE',
              ...(body.companyOwner.ssoSubject ? { ssoSubject: body.companyOwner.ssoSubject } : {}),
              updatedAt: new Date(),
            })
            .where(eq(employees.id, existingOwner.id));
        } else {
          await db.insert(employees).values({
            enterpriseId: enterprise.id,
            legalEntityId: defaultLe.id,
            departmentId: defaultDept.id,
            employeeCode: body.companyOwner.employeeCode ?? 'OWNER-001',
            email: ownerEmail,
            firstName: body.companyOwner.firstName,
            lastName: body.companyOwner.lastName,
            jobTitle: 'Chủ doanh nghiệp',
            role: 'TENANT_ADMIN',
            status: 'ACTIVE',
            hireDate: new Date().toISOString().slice(0, 10),
            dependentsCount: 0,
            nationalId: '000000000000',
            phone: '0900000000',
            ssoSubject: body.companyOwner.ssoSubject ?? null,
            sourceVersion: 1,
          });
        }
      }
    });

    return {
      provisioned: true,
      enterpriseId: enterprise.id,
      tenantSlug: enterprise.slug,
      oidcIssuerUrl: issuer,
      oidcClientId: body.oidcClientId,
    };
  }

  /**
   * 6. Internal Next.js Web BFF Multi-Tenant OIDC Config Lookup:
   * Resolves a tenant's Keycloak issuer + client_id + Vault client_secret for dynamic PKCE login/callback.
   */
  @Public()
  @Get('api/v1/internal/web/oidc-config')
  async getTenantOidcConfigForWebBff(
    @Query('tenant') tenantSlug: string | undefined,
    @Headers('x-internal-web-secret') providedSecret: string | undefined,
  ) {
    this.assertInternalWebSecret(providedSecret);
    const slug = tenantSlug?.trim().toLowerCase();
    if (!slug || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) {
      throw new BadRequestException('Invalid tenant slug.');
    }

    const ent = await this.dbService.withPlatformRead(async (db) => {
      const [row] = await db
        .select({
          id: enterprises.id,
          slug: enterprises.slug,
          oidcIssuerUrl: enterprises.oidcIssuerUrl,
          oidcClientId: enterprises.oidcClientId,
        })
        .from(enterprises)
        .where(eq(enterprises.slug, slug))
        .limit(1);
      return row ?? null;
    });

    if (!ent || !ent.oidcIssuerUrl || !ent.oidcClientId) {
      return { found: false, tenantSlug: slug };
    }

    const vaultSecret = await this.vaultKms.getEnterpriseOidcClientSecret(ent.id);
    return {
      found: true,
      tenantSlug: ent.slug,
      issuer: ent.oidcIssuerUrl.replace(/\/$/, ''),
      clientId: ent.oidcClientId,
      clientSecret: vaultSecret ?? '',
    };
  }
}
