import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { and, eq } from 'drizzle-orm';
import type { PayslipPasswordRule } from '@qhrm/shared';
import { DatabaseService } from '../db/database.service';
import {
  emailDispatchLogs,
  employees,
  legalEntities,
  payrollRuns,
  payslipPasswordPolicies,
  payslips,
} from '../db/schema';
import {
  createEmailProviderFromEnv,
  type EmailAttachment,
  type EmailProviderPort,
} from './email-provider';
import {
  generatePasswordProtectedPayslipPdf,
  resolvePayslipPdfPassword,
  type PayslipPasswordPolicy,
} from '../../contexts/payroll/domain/payslip-pdf-security';

export interface EnqueueEmailJobPayload {
  enterpriseId: string;
  dispatchLogId?: string;
  idempotencyKey: string;
  emailType: 'ATTENDANCE_CONFIRMATION' | 'PAYSLIP_PDF' | 'NOTIFICATION';
  recipientEmail: string;
  subject: string;
  bodyText: string;
  payslipId?: string;
  attachmentFileName?: string;
}

/**
 * Production Async Email Queue powered by BullMQ + Redis (with automatic non-blocking
 * Postgres fallback when Redis is offline in local standalone dev).
 * - Deduplicates via `jobId = idempotencyKey` + Postgres unique index.
 * - Retries up to 5 times with exponential backoff.
 * - Generates password-protected Vietnamese Unicode PDFs inside the background worker.
 * - Tracks QUEUED -> SENT / FAILED / BOUNCED in `email_dispatch_logs`.
 */
@Injectable()
export class EmailQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly provider: EmailProviderPort;
  private redis: IORedis | null = null;
  private workerRedis: IORedis | null = null;
  private queue: Queue<EnqueueEmailJobPayload> | null = null;
  private worker: Worker<EnqueueEmailJobPayload> | null = null;
  private redisHealthy = false;

  constructor(@Inject(DatabaseService) private readonly dbService: DatabaseService) {
    this.provider = createEmailProviderFromEnv();
  }

  async onModuleInit(): Promise<void> {
    if (process.env.ENABLE_BACKGROUND_WORKERS === 'false') return;
    const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6389';
    const isProd = process.env.NODE_ENV === 'production';

    try {
      let connectedOnce = false;
      const conn = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
        connectTimeout: 2_500,
        lazyConnect: true,
        retryStrategy: (times) => {
          if (!connectedOnce && !isProd && times > 2) return null;
          return Math.min(times * 500, 10_000);
        },
      });
      conn.on('error', (err) => {
        this.redisHealthy = false;
        console.error('[EmailQueueService] Redis error:', err.message);
      });
      conn.on('ready', () => {
        this.redisHealthy = true;
      });
      await conn.connect();
      await conn.ping();
      connectedOnce = true;
      this.redis = conn;
      this.redisHealthy = true;

      this.queue = new Queue<EnqueueEmailJobPayload>('qhrm-email-dispatch', {
        connection: conn as never,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 3_000 },
          removeOnComplete: 500,
          removeOnFail: 1_000,
        },
      });
      this.queue.on('error', (err) => {
        console.error('[EmailQueueService] BullMQ Queue error:', err.message);
      });

      const workerConn = conn.duplicate({ maxRetriesPerRequest: null });
      workerConn.on('error', (err) => {
        console.error('[EmailQueueService] Redis worker error:', err.message);
      });
      this.workerRedis = workerConn;

      this.worker = new Worker<EnqueueEmailJobPayload>(
        'qhrm-email-dispatch',
        async (job: Job<EnqueueEmailJobPayload>) => {
          await this.processJob(job.data, job.attemptsMade + 1);
        },
        {
          connection: workerConn as never,
          concurrency: 10,
        },
      );
      this.worker.on('error', (err) => {
        console.error('[EmailQueueService] BullMQ Worker error:', err.message);
      });
      const safeRedisHost = (() => {
        try {
          const u = new URL(redisUrl);
          return `${u.protocol}//${u.host}`;
        } catch {
          return 'redis-configured';
        }
      })();
      console.log(`✅ BullMQ Email Worker active (Redis=${safeRedisHost}, provider=${this.provider.providerName})`);
    } catch {
      this.redisHealthy = false;
      console.log(
        `ℹ️ Redis unavailable; EmailQueueService using non-blocking Postgres fallback worker (provider=${this.provider.providerName})`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    this.workerRedis?.disconnect();
    this.redis?.disconnect();
  }

  isRedisBacked(): boolean {
    return this.redisHealthy;
  }

  getProviderName(): string {
    return this.provider.providerName;
  }

  async sendDirectImmediate(req: {
    to: string;
    subject: string;
    text: string;
    idempotencyKey: string;
  }): Promise<{ provider: string; messageId: string }> {
    return this.provider.send(req);
  }

  async enqueue(job: EnqueueEmailJobPayload): Promise<{ mode: 'bullmq' | 'async-fallback'; jobId: string }> {
    if (this.queue && this.redisHealthy) {
      await this.queue.add(job.emailType, job, {
        jobId: job.idempotencyKey.replace(/:/g, '__'),
      });
      return { mode: 'bullmq', jobId: job.idempotencyKey };
    }

    // Non-blocking background execution so HTTP request returns immediately (202/queued)
    setImmediate(() => {
      this.processJob(job, 1).catch((err) => {
        console.error(`Email fallback worker failed for ${job.idempotencyKey}:`, err);
      });
    });
    return { mode: 'async-fallback', jobId: job.idempotencyKey };
  }

  private async buildPayslipAttachment(
    enterpriseId: string,
    payslipId: string,
    fallbackFileName?: string,
  ): Promise<EmailAttachment | null> {
    const data = await this.dbService.withTenantTx(enterpriseId, async (db) => {
      const [slip] = await db.select().from(payslips).where(eq(payslips.id, payslipId)).limit(1);
      if (!slip) return null;
      const [[emp], [run], [le], [pwd]] = await Promise.all([
        db.select().from(employees).where(eq(employees.id, slip.employeeId)).limit(1),
        db.select().from(payrollRuns).where(eq(payrollRuns.id, slip.payrollRunId)).limit(1),
        db.select().from(legalEntities).where(eq(legalEntities.id, slip.legalEntityId)).limit(1),
        db.select().from(payslipPasswordPolicies).limit(1),
      ]);
      if (!emp || !run) return null;
      const policy: PayslipPasswordPolicy = pwd
        ? {
            rule: pwd.rule as PayslipPasswordRule,
            customPrefix: pwd.customPrefix ?? undefined,
            customHint: pwd.customHint ?? undefined,
          }
        : { rule: 'CCCD' };
      return { slip, emp, run, le, policy };
    });

    if (!data) return null;
    const { password } = resolvePayslipPdfPassword(
      {
        employeeCode: data.emp.employeeCode,
        fullName: `${data.emp.lastName} ${data.emp.firstName}`,
        email: data.emp.email,
        nationalId: data.emp.nationalId,
        phone: data.emp.phone,
      },
      data.policy,
    );

    const pdfBuffer = await generatePasswordProtectedPayslipPdf({
      employeeCode: data.emp.employeeCode,
      employeeName: `${data.emp.lastName} ${data.emp.firstName}`,
      legalEntityName: data.le?.name ?? 'QHRM',
      periodLabel: `${String(data.run.periodMonth).padStart(2, '0')}/${data.run.periodYear}`,
      workedDays: Number(data.slip.workedDays),
      paidLeaveDays: Number(data.slip.paidLeaveDays),
      baseSalaryVnd: data.slip.baseSalaryVnd,
      overtimePayVnd: data.slip.overtimePayVnd,
      taxableAllowanceVnd: data.slip.taxableAllowanceVnd,
      nonTaxableAllowanceVnd: data.slip.nonTaxableAllowanceVnd,
      taxableAdjustmentVnd: data.slip.taxableAdjustmentVnd,
      nonTaxableAdjustmentVnd: data.slip.nonTaxableAdjustmentVnd,
      deductionAdjustmentVnd: data.slip.deductionAdjustmentVnd,
      grossIncomeVnd: data.slip.grossIncomeVnd,
      employeeBhxhVnd: data.slip.employeeBhxhVnd,
      employeeBhytVnd: data.slip.employeeBhytVnd,
      employeeBhtnVnd: data.slip.employeeBhtnVnd,
      employeeInsuranceVnd:
        data.slip.employeeBhxhVnd + data.slip.employeeBhytVnd + data.slip.employeeBhtnVnd,
      taxableIncomeVnd: data.slip.taxableIncomeVnd,
      pitVnd: data.slip.pitVnd,
      netPayVnd: data.slip.netPayVnd,
      userPassword: password,
    });

    const filename =
      fallbackFileName ??
      `PhieuLuong_${data.emp.employeeCode}_${data.run.periodYear}-${String(data.run.periodMonth).padStart(2, '0')}.pdf`;

    return { filename, content: pdfBuffer, contentType: 'application/pdf' };
  }

  async processJob(job: EnqueueEmailJobPayload, attempt: number): Promise<void> {
    try {
      const attachments: EmailAttachment[] = [];
      if (job.emailType === 'PAYSLIP_PDF' && job.payslipId) {
        const pdf = await this.buildPayslipAttachment(
          job.enterpriseId,
          job.payslipId,
          job.attachmentFileName,
        );
        if (!pdf) {
          throw new Error(`Không thể tạo tệp PDF phiếu lương cho payslipId=${job.payslipId}.`);
        }
        attachments.push(pdf);
      }

      const result = await this.provider.send({
        to: job.recipientEmail,
        subject: job.subject,
        text: job.bodyText,
        idempotencyKey: job.idempotencyKey,
        attachments,
      });

      if (job.dispatchLogId) {
        await this.dbService.withTenantTx(job.enterpriseId, async (db) => {
          await db
            .update(emailDispatchLogs)
            .set({
              status: 'SENT',
              attempts: attempt,
              provider: result.provider,
              providerMessageId: result.messageId,
              lastError: null,
              sentAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(emailDispatchLogs.id, job.dispatchLogId!));
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (job.dispatchLogId) {
        await this.dbService.withTenantTx(job.enterpriseId, async (db) => {
          await db
            .update(emailDispatchLogs)
            .set({
              status: 'FAILED',
              attempts: attempt,
              lastError: message.slice(0, 500),
              updatedAt: new Date(),
            })
            .where(eq(emailDispatchLogs.id, job.dispatchLogId!));
        });
      }
      if (this.redisHealthy) {
        throw err; // Let BullMQ schedule exponential retry
      }
    }
  }

  async recordBounceEvent(enterpriseId: string, providerMessageId: string, reason: string): Promise<void> {
    await this.dbService.withTenantTx(enterpriseId, async (db) => {
      await db
        .update(emailDispatchLogs)
        .set({
          status: 'BOUNCED',
          lastError: reason.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(emailDispatchLogs.enterpriseId, enterpriseId),
            eq(emailDispatchLogs.providerMessageId, providerMessageId),
          ),
        );
    });
  }
}
