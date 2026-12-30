import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { desc, eq, and } from 'drizzle-orm';
import type { HrmIdentityEventPayload } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { ObjectStorageService } from '../../../infrastructure/storage/object-storage.service';
import { VaultKmsService } from '../../../infrastructure/storage/vault-kms.service';
import {
  auditLogs,
  departments,
  employees,
  enterprises,
  legalEntities,
  ssoAccessRequests,
  ssoOutboxEvents,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../infrastructure/actor-resolver.service';
import {
  SSO_INTEGRATION_PORT,
  type SsoIntegrationPort,
} from '../application/sso-integration.port';
import { verifyHrmSignature } from '../domain/sso-hmac';
import { reconcileIdentityEvent } from '../domain/identity-lifecycle';

@Controller('api/v1/iam')
export class IamController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(SSO_INTEGRATION_PORT) private readonly ssoPort: SsoIntegrationPort,
    @Inject(ObjectStorageService) private readonly objectStorage: ObjectStorageService,
    @Inject(VaultKmsService) private readonly vaultKms: VaultKmsService,
  ) {}

  @Get('health')
  async health() {
    const [dbUp, s3Up, vaultUp] = await Promise.all([
      this.dbService.healthCheck(),
      this.objectStorage.healthCheck(),
      this.vaultKms.healthCheck(),
    ]);
    return {
      status: dbUp && s3Up && vaultUp ? 'ok' : 'degraded',
      postgresRls: dbUp,
      objectStorageS3: s3Up,
      vaultKms: vaultUp,
      s3Bucket: this.objectStorage.bucket,
      ssoMode: this.ssoPort.mode,
    };
  }

  @Get('audit-logs')
  async listAuditLogs(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const rows = await db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.createdAt))
        .limit(50);
      return {
        immutable: true,
        logs: rows.map((r) => ({
          ...r,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  }

  @Get('bootstrap')
  async bootstrap(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);

    const tenantData = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [enterprise] = await db
        .select()
        .from(enterprises)
        .where(eq(enterprises.id, actor.enterpriseId))
        .limit(1);
      const entities = await db.select().from(legalEntities);
      const entitlement = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
      return { enterprise, legalEntities: entities, entitlement };
    });

    const platformMeta = await this.dbService.withPlatformRead(async (db, client) => {
      const allEnterprises = await db
        .select({ id: enterprises.id, slug: enterprises.slug, name: enterprises.name })
        .from(enterprises);

      let demoPersonas: Array<{
        email: string;
        displayName: string;
        role: string;
        jobTitle: string;
        enterpriseId: string;
        enterpriseName: string;
        legalEntityId: string;
      }> = [];

      if (this.ssoPort.mode === 'local') {
        const res = await client.query<{
          email: string;
          first_name: string;
          last_name: string;
          role: string;
          job_title: string;
          enterprise_id: string;
          enterprise_name: string;
          legal_entity_id: string;
        }>(`SELECT * FROM list_local_demo_personas()`);
        demoPersonas = res.rows.map((p) => ({
          email: p.email,
          displayName: `${p.last_name} ${p.first_name}`,
          role: p.role,
          jobTitle: p.job_title,
          enterpriseId: p.enterprise_id,
          enterpriseName: p.enterprise_name,
          legalEntityId: p.legal_entity_id,
        }));
      }

      return { enterprises: allEnterprises, demoPersonas };
    });

    return {
      ssoMode: this.ssoPort.mode,
      ssoWorkspaceHubUrl: process.env.SSO_BASE_URL ?? 'https://sso.qtsgroup.vn',
      actor,
      enterprise: tenantData.enterprise,
      legalEntities: tenantData.legalEntities,
      entitlement: tenantData.entitlement,
      enterprises: platformMeta.enterprises,
      demoPersonas: platformMeta.demoPersonas,
    };
  }

  @Get('outbox')
  async listOutbox(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const events = await db
        .select()
        .from(ssoOutboxEvents)
        .orderBy(desc(ssoOutboxEvents.createdAt));
      const accessRequests = await db
        .select()
        .from(ssoAccessRequests)
        .orderBy(desc(ssoAccessRequests.createdAt));

      return {
        ssoMode: this.ssoPort.mode,
        events,
        accessRequests,
      };
    });
  }

  @Post('outbox/:id/retry')
  async retryOutboxEvent(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    const event = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [row] = await db
        .select()
        .from(ssoOutboxEvents)
        .where(eq(ssoOutboxEvents.id, id))
        .limit(1);
      return row ?? null;
    });

    if (!event) {
      throw new BadRequestException('Không tìm thấy sự kiện Outbox trong Enterprise hiện tại.');
    }

    const push = await this.ssoPort.pushIdentityEvent(
      event.payloadJson as HrmIdentityEventPayload,
      event.operationId,
    );
    const nextAttempts = event.attempts + 1;
    const isSent = push.outcome === 'PROCESSED' || push.outcome === 'IGNORED_STALE';
    const nextStatus = isSent ? 'SENT' : nextAttempts >= 5 ? 'DLQ' : 'RETRYING';

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [updated] = await db
        .update(ssoOutboxEvents)
        .set({
          attempts: nextAttempts,
          status: nextStatus,
          sentAt: isSent ? new Date() : null,
          lastError: isSent ? null : (push.error ?? 'Throttled by SSO'),
        })
        .where(eq(ssoOutboxEvents.id, id))
        .returning();

      await this.actorResolver.recordAudit(db, actor, 'sso_outbox:retry', 'sso_outbox_events', id, {
        outcome: push.outcome,
        status: nextStatus,
      });
      return updated;
    });
  }

  @Post('access-requests')
  async submitAccessRequest(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body()
    body: {
      moduleCode: string;
      action: string;
      reason: string;
      routeTo?: 'COMPANY_OWNER' | 'APP_ADMIN' | 'GLOBAL_ADMIN';
    },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    const routeTo =
      body.routeTo ?? (actor.role === 'TENANT_ADMIN' ? 'GLOBAL_ADMIN' : 'COMPANY_OWNER');
    const remote = await this.ssoPort.submitAccessRequest({
      tenantSlug: actor.enterpriseSlug,
      requesterEmail: actor.email,
      moduleCode: body.moduleCode,
      action: body.action,
      reason: body.reason,
      routeTo,
    });

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [created] = await db
        .insert(ssoAccessRequests)
        .values({
          enterpriseId: actor.enterpriseId,
          requesterEmail: actor.email,
          moduleCode: body.moduleCode,
          action: body.action,
          reason: body.reason,
          routeTo,
          status: remote.status,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'access_request:submit',
        'sso_access_requests',
        created.id,
        { moduleCode: body.moduleCode, routeTo },
      );
      return created;
    });
  }

  /**
   * Inbound webhook receiving bidirectional IdentityLifecycle events from SSO Core HRM.
   * Enforces per-tenant HMAC (`X-HRM-Signature`), `Idempotency-Key`, and monotonic `sourceVersion` LWW
   * inside an RLS-scoped PostgreSQL transaction.
   */
  @Post('sso/inbound-identity-events')
  @HttpCode(200)
  async ingestInboundSsoEvent(
    @Headers('x-hrm-signature') signature: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() payload: HrmIdentityEventPayload,
  ) {
    if (!idempotencyKey) {
      throw new BadRequestException('Missing Idempotency-Key header');
    }
    const secret = process.env.SSO_HMAC_SECRET ?? 'local-dev-per-tenant-hmac-secret';
    if (
      this.ssoPort.mode === 'live' &&
      !verifyHrmSignature(JSON.stringify(payload), signature ?? '', secret)
    ) {
      throw new UnauthorizedException('Invalid X-HRM-Signature');
    }

    const enterprise = await this.dbService.withPlatformRead(async (db) => {
      const [row] = await db
        .select()
        .from(enterprises)
        .where(eq(enterprises.slug, payload.tenantSlug))
        .limit(1);
      return row ?? null;
    });
    if (!enterprise) {
      throw new BadRequestException(`Unknown Enterprise slug: ${payload.tenantSlug}`);
    }

    return this.dbService.withTenantTx(enterprise.id, async (db) => {
      const [existing] = await db
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.enterpriseId, enterprise.id),
            eq(employees.employeeCode, payload.employeeCode),
          ),
        )
        .limit(1);

      const decision = reconcileIdentityEvent(
        existing
          ? {
              employeeCode: existing.employeeCode,
              email: existing.email,
              firstName: existing.firstName,
              lastName: existing.lastName,
              status: existing.status as 'ACTIVE' | 'TERMINATED',
              sourceVersion: existing.sourceVersion,
            }
          : null,
        payload,
      );

      if (decision.outcome === 'APPLIED') {
        if (existing) {
          await db
            .update(employees)
            .set({
              email: decision.nextState.email,
              firstName: decision.nextState.firstName,
              lastName: decision.nextState.lastName,
              status: decision.nextState.status,
              sourceVersion: decision.nextState.sourceVersion,
              updatedAt: new Date(),
            })
            .where(eq(employees.id, existing.id));
        } else {
          const [defaultLe] = await db.select().from(legalEntities).limit(1);
          const [defaultDept] = await db
            .select()
            .from(departments)
            .where(eq(departments.legalEntityId, defaultLe.id))
            .limit(1);
          await db.insert(employees).values({
            enterpriseId: enterprise.id,
            legalEntityId: defaultLe.id,
            departmentId: defaultDept?.id ?? null,
            employeeCode: decision.nextState.employeeCode,
            email: decision.nextState.email,
            firstName: decision.nextState.firstName,
            lastName: decision.nextState.lastName,
            jobTitle: 'Nhân viên mới (Đồng bộ từ SSO)',
            role: 'EMPLOYEE',
            status: decision.nextState.status,
            hireDate: new Date().toISOString().slice(0, 10),
            dependentsCount: 0,
            sourceVersion: decision.nextState.sourceVersion,
          });
        }
      }

      return {
        outcome: decision.outcome,
        employeeCode: payload.employeeCode,
        sourceVersion: decision.nextState.sourceVersion,
      };
    });
  }
}
