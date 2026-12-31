import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import type { HrmIdentityEventPayload } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { VaultKmsService } from '../../../infrastructure/storage/vault-kms.service';
import { enterprises, ssoOutboxEvents } from '../../../infrastructure/db/schema';
import { SSO_INTEGRATION_PORT, type SsoIntegrationPort } from '../application/sso-integration.port';

/**
 * Background Transactional Outbox Worker:
 * Periodically sweeps PENDING / RETRYING identity events per Enterprise inside RLS-scoped
 * transactions, pushes them to SSO with per-Enterprise Vault HMAC, respects 429 Retry-After
 * & exponential backoff, and moves permanently failing events to DLQ after 5 attempts.
 */
@Injectable()
export class SsoOutboxWorkerService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(SSO_INTEGRATION_PORT) private readonly ssoPort: SsoIntegrationPort,
    @Inject(VaultKmsService) private readonly vaultKms: VaultKmsService,
  ) {}

  onModuleInit(): void {
    if (process.env.ENABLE_BACKGROUND_WORKERS === 'false') return;
    this.timer = setInterval(() => {
      this.sweepAllEnterprises().catch((err) => {
        console.error('SSO Outbox Worker sweep error:', err);
      });
    }, 15_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweepAllEnterprises(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let processed = 0;

    try {
      const ents = await this.dbService.withPlatformRead(async (db) =>
        db.select({ id: enterprises.id }).from(enterprises),
      );

      for (const ent of ents) {
        processed += await this.sweepEnterprise(ent.id);
      }
    } finally {
      this.running = false;
    }
    return processed;
  }

  async sweepEnterprise(enterpriseId: string): Promise<number> {
    const now = new Date();
    const dueEvents = await this.dbService.withTenantTx(enterpriseId, async (db) =>
      db
        .select()
        .from(ssoOutboxEvents)
        .where(
          and(
            inArray(ssoOutboxEvents.status, ['PENDING', 'RETRYING']),
            or(isNull(ssoOutboxEvents.nextRetryAt), lte(ssoOutboxEvents.nextRetryAt, now)),
          ),
        )
        .limit(20),
    );

    if (dueEvents.length === 0) return 0;
    const hmacSecret = await this.vaultKms.getEnterpriseHmacSecret(enterpriseId);

    for (const ev of dueEvents) {
      const nextAttempts = ev.attempts + 1;
      try {
        const push = await this.ssoPort.pushIdentityEvent(
          ev.payloadJson as HrmIdentityEventPayload,
          ev.operationId,
          hmacSecret,
        );
        const isSent = push.outcome === 'PROCESSED' || push.outcome === 'IGNORED_STALE';
        const nextStatus = isSent ? 'SENT' : nextAttempts >= 5 ? 'DLQ' : 'RETRYING';
        const delaySec =
          push.outcome === 'THROTTLED'
            ? (push.retryAfterSeconds ?? 30)
            : Math.min(300, 2 ** nextAttempts * 5);

        await this.dbService.withTenantTx(enterpriseId, async (db) => {
          await db
            .update(ssoOutboxEvents)
            .set({
              attempts: nextAttempts,
              status: nextStatus,
              sentAt: isSent ? new Date() : null,
              nextRetryAt: isSent || nextStatus === 'DLQ' ? null : new Date(Date.now() + delaySec * 1000),
              lastError: isSent ? null : (push.error ?? push.outcome),
            })
            .where(eq(ssoOutboxEvents.id, ev.id));
        });
      } catch (err) {
        const nextStatus = nextAttempts >= 5 ? 'DLQ' : 'RETRYING';
        const delaySec = Math.min(300, 2 ** nextAttempts * 5);
        await this.dbService.withTenantTx(enterpriseId, async (db) => {
          await db
            .update(ssoOutboxEvents)
            .set({
              attempts: nextAttempts,
              status: nextStatus,
              nextRetryAt: nextStatus === 'DLQ' ? null : new Date(Date.now() + delaySec * 1000),
              lastError: err instanceof Error ? err.message : String(err),
            })
            .where(eq(ssoOutboxEvents.id, ev.id));
        });
      }
    }
    return dueEvents.length;
  }
}
