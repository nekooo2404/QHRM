import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { SESClient, SendRawEmailCommand } from '@aws-sdk/client-ses';

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface EmailSendRequest {
  to: string;
  subject: string;
  text: string;
  idempotencyKey: string;
  attachments?: EmailAttachment[];
}

export interface EmailSendResult {
  provider: 'smtp' | 'resend' | 'ses' | 'console';
  messageId: string;
}

export interface EmailProviderPort {
  readonly providerName: 'smtp' | 'resend' | 'ses' | 'console';
  send(req: EmailSendRequest): Promise<EmailSendResult>;
}

export class SmtpEmailProvider implements EmailProviderPort {
  readonly providerName = 'smtp' as const;
  private readonly transporter: ReturnType<typeof nodemailer.createTransport>;
  private readonly from: string;

  constructor() {
    this.from = process.env.EMAIL_FROM ?? 'QHRM Payroll & HR <no-reply@qtsgroup.vn>';
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST ?? '127.0.0.1',
      port: Number(process.env.SMTP_PORT ?? 1025),
      secure: process.env.SMTP_SECURE === 'true',
      ...(process.env.SMTP_USER
        ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } }
        : {}),
      connectionTimeout: 8_000,
      socketTimeout: 10_000,
    });
  }

  async send(req: EmailSendRequest): Promise<EmailSendResult> {
    const info = await this.transporter.sendMail({
      from: this.from,
      to: req.to,
      subject: req.subject,
      text: req.text,
      headers: { 'X-Idempotency-Key': req.idempotencyKey },
      attachments: req.attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType,
      })),
    });
    return { provider: 'smtp', messageId: info.messageId || `smtp-${randomUUID()}` };
  }
}

export class ResendEmailProvider implements EmailProviderPort {
  readonly providerName = 'resend' as const;
  private readonly apiKey: string;
  private readonly from: string;

  constructor() {
    this.apiKey = process.env.RESEND_API_KEY ?? '';
    this.from = process.env.EMAIL_FROM ?? 'QHRM Payroll & HR <no-reply@qtsgroup.vn>';
  }

  async send(req: EmailSendRequest): Promise<EmailSendResult> {
    if (!this.apiKey) {
      throw new Error('RESEND_API_KEY is not configured.');
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': req.idempotencyKey,
      },
      body: JSON.stringify({
        from: this.from,
        to: [req.to],
        subject: req.subject,
        text: req.text,
        attachments: req.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content.toString('base64'),
        })),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Resend API error (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as { id?: string };
    return { provider: 'resend', messageId: json.id ?? `resend-${randomUUID()}` };
  }
}

export class AwsSesEmailProvider implements EmailProviderPort {
  readonly providerName = 'ses' as const;
  private readonly client: SESClient;
  private readonly from: string;

  constructor() {
    this.from = process.env.EMAIL_FROM ?? 'QHRM Payroll & HR <no-reply@qtsgroup.vn>';
    this.client = new SESClient({
      region: process.env.AWS_SES_REGION ?? 'ap-southeast-1',
      requestHandler: {
        requestTimeout: 10_000,
      } as never,
    });
  }

  async send(req: EmailSendRequest): Promise<EmailSendResult> {
    // Build RFC-2822 raw MIME message using nodemailer stream transport
    const composer = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const compiled = await composer.sendMail({
      from: this.from,
      to: req.to,
      subject: req.subject,
      text: req.text,
      headers: { 'X-Idempotency-Key': req.idempotencyKey },
      attachments: req.attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType,
      })),
    });
    const rawBuffer = compiled.message as Buffer;
    const out = await this.client.send(
      new SendRawEmailCommand({
        RawMessage: { Data: rawBuffer },
      }),
    );
    return { provider: 'ses', messageId: out.MessageId ?? `ses-${randomUUID()}` };
  }
}

export class ConsoleEmailProvider implements EmailProviderPort {
  readonly providerName = 'console' as const;

  async send(req: EmailSendRequest): Promise<EmailSendResult> {
    console.log(
      `📧 [EMAIL:console] to=${req.to} subject="${req.subject}" attachments=${req.attachments?.length ?? 0} key=${req.idempotencyKey}`,
    );
    return { provider: 'console', messageId: `console-${randomUUID()}` };
  }
}

export function createEmailProviderFromEnv(): EmailProviderPort {
  const mode = (process.env.EMAIL_PROVIDER ?? 'smtp').toLowerCase();
  if (mode === 'resend') return new ResendEmailProvider();
  if (mode === 'ses') return new AwsSesEmailProvider();
  if (mode === 'console') return new ConsoleEmailProvider();
  return new SmtpEmailProvider();
}
