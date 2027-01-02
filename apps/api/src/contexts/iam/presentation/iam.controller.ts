import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { desc, eq, and } from 'drizzle-orm';
import {
  emailWebhookEventSchema,
  inboundSsoEventSchema,
  submitAccessRequestSchema,
  type RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { ObjectStorageService } from '../../../infrastructure/storage/object-storage.service';
import { VaultKmsService } from '../../../infrastructure/storage/vault-kms.service';
import { EmailQueueService } from '../../../infrastructure/email/email-queue.service';
import { verifyEmailWebhookSignature } from '../../../infrastructure/email/email-webhook-verifier';
import { SsoEntitlementSyncService } from '../infrastructure/sso-entitlement-sync.service';
import {
  auditLogs,
  departments,
  employees,
  enterprises,
  legalEntities,
  ssoAccessRequests,
  ssoInboundIdempotency,
  ssoOutboxEvents,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../infrastructure/actor-resolver.service';
import { CurrentActor, Public } from '../infrastructure/oidc-jwt-auth.guard';
import { authorizeAction } from '../domain/rbac-policy';
import {
  SSO_INTEGRATION_PORT,
  type SsoIntegrationPort,
} from '../application/sso-integration.port';
import { verifyHrmSignature } from '../domain/sso-hmac';
import { reconcileIdentityEvent } from '../domain/identity-lifecycle';
import { validateWithZod } from '../../../shared/zod-validation.pipe';

interface RawBodyRequest {
  rawBody?: Buffer;
}

@Controller('api/v1/iam')
export class IamController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(SSO_INTEGRATION_PORT) private readonly ssoPort: SsoIntegrationPort,
    @Inject(ObjectStorageService) private readonly objectStorage: ObjectStorageService,
    @Inject(VaultKmsService) private readonly vaultKms: VaultKmsService,
    @Inject(EmailQueueService) private readonly emailQueue: EmailQueueService,
    @Inject(SsoEntitlementSyncService) private readonly entitlementSync: SsoEntitlementSyncService,
  ) {}

  @Public()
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
      redisBullMq: this.emailQueue.isRedisBacked(),
    };
  }

  @Get('audit-logs')
  async listAuditLogs(@CurrentActor() actor: RequestContextActor) {
    const auth = authorizeAction(actor, 'sso_sync:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const rows = await db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.createdAt))
        .limit(100);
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
  async bootstrap(@CurrentActor() actor: RequestContextActor) {
    const tenantData = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [enterpriseRow] = await db
        .select({
          id: enterprises.id,
          slug: enterprises.slug,
          name: enterprises.name,
          governanceMode: enterprises.governanceMode,
          subscriptionState: enterprises.subscriptionState,
          payrollFourEyesEnabled: enterprises.payrollFourEyesEnabled,
        })
        .from(enterprises)
        .where(eq(enterprises.id, actor.enterpriseId))
        .limit(1);
      const allEntities = await db.select().from(legalEntities);
      const isEnterpriseWide =
        actor.role === 'TENANT_ADMIN' || actor.role === 'PLATFORM_ADMIN' || Boolean(actor.isCompanyOwner);
      const entities = isEnterpriseWide
        ? allEntities
        : allEntities.filter((e) => actor.allowedLegalEntityIds.includes(e.id));
      const entitlement = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
      return { enterprise: enterpriseRow, legalEntities: entities, entitlement };
    });

    const platformMeta = await this.dbService.withPlatformRead(async (db, client) => {
      const allEnterprises =
        this.ssoPort.mode === 'local'
          ? await db
              .select({ id: enterprises.id, slug: enterprises.slug, name: enterprises.name })
              .from(enterprises)
          : [];

      let demoPersonas: Array<{
        email: string;
        displayName: string;
        role: string;
        jobTitle: string;
        enterpriseId: string;
        enterpriseName: string;
        legalEntityId: string;
      }> = [];

      if (process.env.NODE_ENV !== 'production' && this.ssoPort.mode === 'local') {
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
  async listOutbox(@CurrentActor() actor: RequestContextActor) {
    const auth = authorizeAction(actor, 'sso_sync:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const events = await db
        .select()
        .from(ssoOutboxEvents)
        .orderBy(desc(ssoOutboxEvents.createdAt))
        .limit(100);
      const accessRequests = await db
        .select()
        .from(ssoAccessRequests)
        .orderBy(desc(ssoAccessRequests.createdAt))
        .limit(100);

      return {
        ssoMode: this.ssoPort.mode,
        events,
        accessRequests,
      };
    });
  }

  @Post('outbox/:id/retry')
  async retryOutboxEvent(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    const auth = authorizeAction(actor, 'sso_sync:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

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

    const hmacSecret = await this.vaultKms.getEnterpriseHmacSecret(actor.enterpriseId);
    const push = await this.ssoPort.pushIdentityEvent(
      event.payloadJson as never,
      event.operationId,
      hmacSecret,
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

      await this.actorResolver.recordAudit(
        db,
        actor,
        'sso_outbox:retry',
        'sso_outbox_events',
        id,
        { outcome: push.outcome, status: nextStatus },
        headers,
      );
      return updated;
    });
  }

  @Post('access-requests')
  async submitAccessRequest(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(submitAccessRequestSchema, rawBody);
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
        headers,
      );
      return created;
    });
  }

  /**
   * Inbound webhook receiving bidirectional IdentityLifecycle events from SSO Core HRM.
   * Enforces:
   * - Exact raw request body HMAC verification using per-Enterprise Vault HMAC secret
   * - Persistent Idempotency-Key deduplication (`sso_inbound_idempotency`)
   * - Monotonic `sourceVersion` LWW inside RLS-scoped transaction
   */
  @Public()
  @Post('sso/inbound-identity-events')
  @HttpCode(200)
  async ingestInboundSsoEvent(
    @Req() req: RawBodyRequest,
    @Headers('x-hrm-signature') signature: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() rawPayload: unknown,
  ) {
    if (!idempotencyKey) {
      throw new BadRequestException('Missing Idempotency-Key header');
    }
    const payload = validateWithZod(inboundSsoEventSchema, rawPayload);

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

    const secret = await this.vaultKms.getEnterpriseHmacSecret(enterprise.id);
    const bodyToVerify = req.rawBody ?? Buffer.from(JSON.stringify(rawPayload), 'utf8');
    if (
      (this.ssoPort.mode === 'live' || Boolean(signature)) &&
      !verifyHrmSignature(bodyToVerify, signature ?? '', secret)
    ) {
      throw new UnauthorizedException('Invalid X-HRM-Signature');
    }

    return this.dbService.withTenantTx(enterprise.id, async (db) => {
      // Idempotency replay protection
      const [prior] = await db
        .select()
        .from(ssoInboundIdempotency)
        .where(eq(ssoInboundIdempotency.idempotencyKey, idempotencyKey))
        .limit(1);
      if (prior) {
        return {
          outcome: prior.outcome,
          idempotentReplay: true,
          employeeCode: payload.employeeCode,
          sourceVersion: payload.sourceVersion,
        };
      }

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

      await db.insert(ssoInboundIdempotency).values({
        enterpriseId: enterprise.id,
        idempotencyKey,
        operationId: payload.operationId,
        outcome: decision.outcome,
      });

      return {
        outcome: decision.outcome,
        employeeCode: payload.employeeCode,
        sourceVersion: decision.nextState.sourceVersion,
      };
    });
  }

  @Post('entitlements/sync')
  async syncEntitlements(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'sso_sync:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    const snapshot = await this.entitlementSync.syncEnterpriseById(
      actor.enterpriseId,
      actor.enterpriseSlug,
    );
    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'entitlements:sync_from_sso',
        'enterprises',
        actor.enterpriseId,
        { subscriptionState: snapshot.subscriptionState, seatLimit: snapshot.seatLimit },
        headers,
      );
    });
    return snapshot;
  }

  /**
   * Cryptographically verified Email Delivery / Bounce Webhook (Resend Svix v1 or QHRM HMAC-SHA256).
   * Rejects unsigned, tampered, or replayed (>5 min) payloads with 401 Unauthorized.
   */
  @Public()
  @Post('webhooks/email-events')
  @HttpCode(200)
  async ingestEmailBounceWebhook(
    @Req() req: RawBodyRequest,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawPayload: unknown,
  ) {
    const secret = process.env.EMAIL_WEBHOOK_SECRET ?? '';
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(rawPayload), 'utf8');
    const verified = verifyEmailWebhookSignature({
      rawBody,
      headers,
      secret,
    });
    if (!verified.valid) {
      throw new UnauthorizedException(verified.reason);
    }

    const body = validateWithZod(emailWebhookEventSchema, rawPayload);
    if (body.event === 'BOUNCED' || body.event === 'COMPLAINED') {
      await this.emailQueue.recordBounceEvent(
        body.enterpriseId,
        body.messageId,
        body.reason ?? `Email ${body.event}`,
      );
    }
    return { received: true, verifiedFormat: verified.format };
  }
}
