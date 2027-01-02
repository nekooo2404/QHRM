import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type {
  NotificationCategory,
  NotificationChannelType,
  RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService, type QhrmDb } from '../db/database.service';
import {
  notificationChannelConfigs,
  notifications,
  pushSubscriptions,
} from '../db/schema';
import { EmailQueueService } from '../email/email-queue.service';
import { ActorResolverService } from '../../contexts/iam/infrastructure/actor-resolver.service';

export interface NotifyRecipientInput {
  enterpriseId: string;
  recipientEmployeeId?: string | null;
  recipientEmail: string;
  category: NotificationCategory;
  title: string;
  body: string;
  actionUrl?: string;
  resourceType?: string;
  resourceId?: string;
  sendEmail?: boolean;
  broadcastWebhooks?: boolean;
}

const ALL_CHANNELS: NotificationChannelType[] = ['ZALO_ZNS', 'TELEGRAM', 'SLACK', 'MS_TEAMS'];

function maskSecret(secret: string | null | undefined): string | null {
  if (!secret) return null;
  if (secret.length <= 8) return '••••••••';
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

@Injectable()
export class NotificationHubService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(EmailQueueService) private readonly emailQueue: EmailQueueService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
  ) {}

  /**
   * Inserts an In-App notification inside an existing tenant transaction and schedules
   * non-blocking Email + configured Chat Webhook delivery outside the DB commit.
   */
  async createInTx(db: QhrmDb, input: NotifyRecipientInput): Promise<{ id: string }> {
    const [row] = await db
      .insert(notifications)
      .values({
        enterpriseId: input.enterpriseId,
        recipientEmployeeId: input.recipientEmployeeId ?? null,
        recipientEmail: input.recipientEmail.toLowerCase(),
        category: input.category,
        title: input.title.slice(0, 200),
        body: input.body,
        actionUrl: input.actionUrl ?? null,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
      })
      .returning({ id: notifications.id });

    return row;
  }

  /**
   * Fires asynchronous outbound Email and per-tenant Chat Webhooks (Zalo ZNS / Telegram / Slack / MS Teams)
   * safely outside HTTP DB transactions with strict 8-second timeouts.
   */
  async dispatchExternalAsync(input: NotifyRecipientInput): Promise<void> {
    if (input.sendEmail && input.recipientEmail) {
      const idem = `notif:${input.enterpriseId}:${input.resourceId ?? randomUUID()}:${input.recipientEmail}:${Date.now()}`;
      this.emailQueue
        .enqueue({
          enterpriseId: input.enterpriseId,
          idempotencyKey: idem,
          emailType: 'NOTIFICATION',
          recipientEmail: input.recipientEmail,
          subject: `[QHRM] ${input.title}`,
          bodyText: `${input.body}\n\nXem chi tiết tại: ${(process.env.APP_PUBLIC_URL ?? 'https://hrm.qtsgroup.vn').replace(/\/$/, '')}${input.actionUrl ?? '/'}`,
        })
        .catch((err) => {
          console.error('Notification email enqueue failed:', err);
        });
    }

    if (input.broadcastWebhooks) {
      setImmediate(() => {
        this.broadcastToEnabledChannels(input.enterpriseId, input.title, input.body, input.actionUrl).catch(
          (err) => {
            console.error('Notification webhook broadcast failed:', err);
          },
        );
      });
    }
  }

  async notifyMany(
    enterpriseId: string,
    recipients: Array<{ employeeId?: string | null; email: string }>,
    payload: {
      category: NotificationCategory;
      title: string;
      body: string;
      actionUrl?: string;
      resourceType?: string;
      resourceId?: string;
      sendEmail?: boolean;
      broadcastWebhooks?: boolean;
      skipInAppRecord?: boolean;
    },
  ): Promise<void> {
    const dedup = new Map<string, { employeeId?: string | null; email: string }>();
    for (const r of recipients) {
      const key = r.email.trim().toLowerCase();
      if (key && !dedup.has(key)) dedup.set(key, { employeeId: r.employeeId, email: key });
    }
    if (dedup.size === 0) return;

    if (!payload.skipInAppRecord) {
      await this.dbService.withTenantTx(enterpriseId, async (db) => {
        for (const r of dedup.values()) {
          await this.createInTx(db, {
            enterpriseId,
            recipientEmployeeId: r.employeeId,
            recipientEmail: r.email,
            ...payload,
          });
        }
      });
    }

    let broadcasted = false;
    for (const r of dedup.values()) {
      await this.dispatchExternalAsync({
        enterpriseId,
        recipientEmployeeId: r.employeeId,
        recipientEmail: r.email,
        ...payload,
        broadcastWebhooks: Boolean(payload.broadcastWebhooks && !broadcasted),
      });
      broadcasted = true;
    }
  }

  async listMyNotifications(actor: RequestContextActor, limit = 30) {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const recipientEmail = actor.email.toLowerCase();
    return this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      const [rows, unreadCountRes] = await Promise.all([
        db
          .select()
          .from(notifications)
          .where(eq(notifications.recipientEmail, recipientEmail))
          .orderBy(desc(notifications.createdAt))
          .limit(safeLimit),
        client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM notifications WHERE recipient_email = $1 AND is_read = false`,
          [recipientEmail],
        ),
      ]);

      const unreadCount = Number(unreadCountRes.rows[0]?.cnt ?? 0);
      return {
        unreadCount,
        items: rows.map((r) => ({
          id: r.id,
          category: r.category,
          title: r.title,
          body: r.body,
          actionUrl: r.actionUrl,
          resourceType: r.resourceType,
          resourceId: r.resourceId,
          isRead: r.isRead,
          readAt: r.readAt ? r.readAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  }

  async markAsRead(actor: RequestContextActor, notificationId: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [updated] = await db
        .update(notifications)
        .set({ isRead: true, readAt: new Date() })
        .where(
          and(
            eq(notifications.id, notificationId),
            eq(notifications.recipientEmail, actor.email.toLowerCase()),
          ),
        )
        .returning({ id: notifications.id, isRead: notifications.isRead });
      return updated ?? { id: notificationId, isRead: true };
    });
  }

  async markAllAsRead(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: new Date() })
        .where(
          and(
            eq(notifications.recipientEmail, actor.email.toLowerCase()),
            eq(notifications.isRead, false),
          ),
        );
      return { ok: true };
    });
  }

  async savePushSubscription(
    actor: RequestContextActor,
    body: { endpoint: string; keys: { p256dh: string; auth: string } },
    userAgent?: string,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await db
        .insert(pushSubscriptions)
        .values({
          enterpriseId: actor.enterpriseId,
          employeeId: actor.employeeId,
          userEmail: actor.email.toLowerCase(),
          endpoint: body.endpoint,
          p256dh: body.keys.p256dh,
          authKey: body.keys.auth,
          userAgent: userAgent?.slice(0, 250) ?? null,
        })
        .onConflictDoNothing();
      return { subscribed: true };
    });
  }

  private assertCanManageChannels(actor: RequestContextActor) {
    if (
      actor.role !== 'TENANT_ADMIN' &&
      actor.role !== 'PLATFORM_ADMIN' &&
      actor.role !== 'ENTITY_HR_ADMIN' &&
      !actor.isCompanyOwner
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Chỉ Chủ doanh nghiệp hoặc Quản trị nhân sự mới có quyền cấu hình kênh thông báo.',
        action: 'notifications:manage',
        routeTo: 'COMPANY_OWNER',
      });
    }
  }

  async getChannelSettings(actor: RequestContextActor) {
    this.assertCanManageChannels(actor);
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const rows = await db.select().from(notificationChannelConfigs);
      const map = new Map(rows.map((r) => [r.channelType, r]));

      return {
        smtp: {
          provider: this.emailQueue.getProviderName(),
          host: process.env.SMTP_HOST ?? '(chưa cấu hình)',
          port: Number(process.env.SMTP_PORT ?? 465),
          secure: process.env.SMTP_SECURE === 'true',
          from: process.env.EMAIL_FROM ?? 'QHRM Payroll & HR <no-reply@qtsgroup.vn>',
          configured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
          queueMode: this.emailQueue.isRedisBacked() ? 'bullmq' : 'async-fallback',
        },
        channels: ALL_CHANNELS.map((type) => {
          const existing = map.get(type);
          return {
            channelType: type,
            enabled: existing?.enabled ?? false,
            endpointUrl: existing?.endpointUrl ?? null,
            hasSecretToken: Boolean(existing?.secretToken),
            secretTokenMasked: maskSecret(existing?.secretToken),
            config: existing?.configJson ?? {},
            updatedBy: existing?.updatedBy ?? null,
            updatedAt: existing?.updatedAt ? existing.updatedAt.toISOString() : null,
          };
        }),
      };
    });
  }

  private isBlockedIpAddress(ip: string): boolean {
    const clean = ip.trim().toLowerCase().replace(/^::ffff:/, '');
    if (isIP(clean) === 4) {
      const [a, b] = clean.split('.').map(Number);
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        a >= 224
      ) {
        return true;
      }
      return false;
    }
    if (isIP(clean) === 6) {
      if (
        clean === '::1' ||
        clean === '::' ||
        clean.startsWith('fc') ||
        clean.startsWith('fd') ||
        clean.startsWith('fe8') ||
        clean.startsWith('fe9') ||
        clean.startsWith('fea') ||
        clean.startsWith('feb')
      ) {
        return true;
      }
      return false;
    }
    return true;
  }

  private async assertSafeOutboundWebhookUrl(
    rawUrl: string,
    channelType: NotificationChannelType,
  ): Promise<string> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      throw new BadRequestException('URL Webhook không hợp lệ.');
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException('Webhook URL bắt buộc sử dụng giao thức HTTPS.');
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      !host.includes('.')
    ) {
      throw new BadRequestException('Không được phép trỏ Webhook tới địa chỉ mạng nội bộ.');
    }

    if (channelType === 'SLACK' && host !== 'hooks.slack.com' && !host.endsWith('.slack.com')) {
      throw new BadRequestException('Slack Webhook chỉ chấp nhận tên miền *.slack.com.');
    }
    if (
      channelType === 'MS_TEAMS' &&
      !host.endsWith('.webhook.office.com') &&
      !host.endsWith('.logic.azure.com') &&
      !host.endsWith('.api.powerplatform.com')
    ) {
      throw new BadRequestException('MS Teams Webhook chỉ chấp nhận tên miền *.webhook.office.com / *.logic.azure.com.');
    }
    if (channelType === 'ZALO_ZNS' && host !== 'business.openapi.zalo.me' && !host.endsWith('.zalo.me')) {
      throw new BadRequestException('Zalo ZNS chỉ chấp nhận tên miền *.zalo.me.');
    }

    if (isIP(host)) {
      if (this.isBlockedIpAddress(host)) {
        throw new BadRequestException('Webhook IP thuộc dải mạng nội bộ bị chặn (SSRF protection).');
      }
      return parsed.toString();
    }

    let records: Array<{ address: string }>;
    try {
      records = await lookup(host, { all: true });
    } catch {
      throw new BadRequestException('Không thể phân giải tên miền Webhook.');
    }
    if (records.length === 0 || records.some((r) => this.isBlockedIpAddress(r.address))) {
      throw new BadRequestException('Tên miền Webhook phân giải về IP nội bộ bị chặn (SSRF protection).');
    }
    return parsed.toString();
  }

  async upsertChannelSetting(
    actor: RequestContextActor,
    channelType: NotificationChannelType,
    body: {
      enabled: boolean;
      endpointUrl?: string | null;
      secretToken?: string | null;
      config?: Record<string, unknown>;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManageChannels(actor);
    if (body.endpointUrl && body.endpointUrl.trim()) {
      await this.assertSafeOutboundWebhookUrl(body.endpointUrl, channelType);
    }
    if (
      channelType === 'TELEGRAM' &&
      body.secretToken &&
      body.secretToken.trim() &&
      !/^\d+:[A-Za-z0-9_-]{20,}$/.test(body.secretToken.trim())
    ) {
      throw new BadRequestException('Telegram Bot Token không đúng định dạng chuẩn.');
    }
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(notificationChannelConfigs)
        .where(eq(notificationChannelConfigs.channelType, channelType))
        .limit(1);

      const nextSecret =
        body.secretToken && body.secretToken.trim().length > 0
          ? body.secretToken.trim()
          : (existing?.secretToken ?? null);

      let saved;
      if (existing) {
        [saved] = await db
          .update(notificationChannelConfigs)
          .set({
            enabled: body.enabled,
            endpointUrl: body.endpointUrl !== undefined ? body.endpointUrl : existing.endpointUrl,
            secretToken: nextSecret,
            configJson: body.config ?? existing.configJson,
            updatedBy: actor.email,
            updatedAt: new Date(),
          })
          .where(eq(notificationChannelConfigs.id, existing.id))
          .returning();
      } else {
        [saved] = await db
          .insert(notificationChannelConfigs)
          .values({
            enterpriseId: actor.enterpriseId,
            channelType,
            enabled: body.enabled,
            endpointUrl: body.endpointUrl ?? null,
            secretToken: nextSecret,
            configJson: body.config ?? {},
            updatedBy: actor.email,
          })
          .returning();
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'notifications:update_channel',
        'notification_channel_configs',
        saved.id,
        { channelType, enabled: body.enabled },
        headers,
      );

      return {
        channelType: saved.channelType,
        enabled: saved.enabled,
        endpointUrl: saved.endpointUrl,
        hasSecretToken: Boolean(saved.secretToken),
        secretTokenMasked: maskSecret(saved.secretToken),
        config: saved.configJson,
        updatedAt: saved.updatedAt.toISOString(),
      };
    });
  }

  async sendTestSmtpEmail(
    actor: RequestContextActor,
    toEmail: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManageChannels(actor);
    const result = await this.emailQueue.sendDirectImmediate({
      to: toEmail,
      subject: '[QHRM] Kiểm tra kết nối máy chủ Email SMTP thành công',
      text: [
        'Xin chào,',
        '',
        `Đây là email kiểm tra gửi từ hệ thống QHRM Enterprise (${actor.enterpriseSlug}).`,
        `Người thực hiện: ${actor.displayName} (${actor.email})`,
        `Thời gian: ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
        '',
        'Nếu bạn nhận được email này, cấu hình SMTP (chấm công, phiếu lương PDF mã hóa & thông báo phê duyệt) đã hoạt động ổn định.',
      ].join('\n'),
      idempotencyKey: `smtp-test:${actor.enterpriseId}:${Date.now()}`,
    });

    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'notifications:smtp_test',
        'smtp',
        null,
        { toEmail, provider: result.provider, messageId: result.messageId },
        headers,
      );
    });

    return { ok: true, ...result, toEmail };
  }

  async sendTestChannel(
    actor: RequestContextActor,
    channelType: NotificationChannelType,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManageChannels(actor);
    const cfg = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [row] = await db
        .select()
        .from(notificationChannelConfigs)
        .where(eq(notificationChannelConfigs.channelType, channelType))
        .limit(1);
      return row ?? null;
    });

    if (!cfg) {
      throw new BadRequestException(`Kênh ${channelType} chưa được cấu hình.`);
    }

    await this.deliverSingleChannel(
      cfg,
      'Kiểm tra kết nối QHRM',
      `Kênh ${channelType} đã kết nối thành công bởi ${actor.displayName} (${actor.email}).`,
      '/settings',
    );

    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'notifications:channel_test',
        'notification_channel_configs',
        cfg.id,
        { channelType },
        headers,
      );
    });

    return { ok: true, channelType };
  }

  private async broadcastToEnabledChannels(
    enterpriseId: string,
    title: string,
    body: string,
    actionUrl?: string,
  ): Promise<void> {
    const enabledChannels = await this.dbService.withTenantTx(enterpriseId, async (db) =>
      db
        .select()
        .from(notificationChannelConfigs)
        .where(eq(notificationChannelConfigs.enabled, true)),
    );

    for (const cfg of enabledChannels) {
      try {
        await this.deliverSingleChannel(cfg, title, body, actionUrl);
      } catch (err) {
        console.error(`Outbound channel ${cfg.channelType} failed:`, err);
      }
    }
  }

  private async deliverSingleChannel(
    cfg: typeof notificationChannelConfigs.$inferSelect,
    title: string,
    body: string,
    actionUrl?: string,
  ): Promise<void> {
    const baseUrl = (process.env.APP_PUBLIC_URL ?? 'https://hrm.qtsgroup.vn').replace(/\/$/, '');
    const fullLink = `${baseUrl}${actionUrl ?? '/'}`;
    const config = (cfg.configJson ?? {}) as Record<string, unknown>;

    if (cfg.channelType === 'TELEGRAM') {
      const chatId = typeof config.chatId === 'string' ? config.chatId.trim() : '';
      const botToken = cfg.secretToken?.trim() ?? '';
      if (!botToken || !chatId) {
        throw new BadRequestException('Telegram cần nhập Bot Token và Chat ID.');
      }
      if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(botToken)) {
        throw new BadRequestException('Telegram Bot Token không hợp lệ.');
      }
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: `🔔 ${title}\n${body}\n${fullLink}`,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) throw new Error(`Telegram HTTP ${res.status}`);
      return;
    }

    if (cfg.channelType === 'SLACK') {
      const webhookUrl = cfg.endpointUrl?.trim() ?? '';
      if (!webhookUrl) throw new BadRequestException('Slack cần nhập Incoming Webhook URL.');
      const safeUrl = await this.assertSafeOutboundWebhookUrl(webhookUrl, 'SLACK');
      const res = await fetch(safeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `*${title}*\n${body}\n<${fullLink}|Mở QHRM>`,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) throw new Error(`Slack HTTP ${res.status}`);
      return;
    }

    if (cfg.channelType === 'MS_TEAMS') {
      const webhookUrl = cfg.endpointUrl?.trim() ?? '';
      if (!webhookUrl) throw new BadRequestException('Microsoft Teams cần nhập Webhook URL.');
      const safeUrl = await this.assertSafeOutboundWebhookUrl(webhookUrl, 'MS_TEAMS');
      const res = await fetch(safeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          '@type': 'MessageCard',
          summary: title,
          themeColor: '0B57D0',
          title: `QHRM — ${title}`,
          text: `${body}\n\n[Mở QHRM](${fullLink})`,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) throw new Error(`MS Teams HTTP ${res.status}`);
      return;
    }

    if (cfg.channelType === 'ZALO_ZNS') {
      const endpoint = cfg.endpointUrl?.trim() || 'https://business.openapi.zalo.me/message/template';
      const safeUrl = await this.assertSafeOutboundWebhookUrl(endpoint, 'ZALO_ZNS');
      const accessToken = cfg.secretToken?.trim() ?? '';
      const phone = typeof config.defaultPhone === 'string' ? config.defaultPhone.trim() : '';
      const templateId = typeof config.templateId === 'string' ? config.templateId.trim() : '';
      if (!accessToken || !templateId) {
        throw new BadRequestException('Zalo ZNS cần nhập Access Token và Template ID.');
      }
      const res = await fetch(safeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          access_token: accessToken,
        },
        body: JSON.stringify({
          phone,
          template_id: templateId,
          template_data: { title, body, url: fullLink },
          tracking_id: `qhrm-${Date.now()}`,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) throw new Error(`Zalo ZNS HTTP ${res.status}`);
    }
  }
}
