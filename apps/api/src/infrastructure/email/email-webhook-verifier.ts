import { createHmac, timingSafeEqual } from 'node:crypto';

export interface WebhookVerifyHeaders {
  'x-webhook-signature'?: string | string[];
  'x-webhook-timestamp'?: string | string[];
  'svix-id'?: string | string[];
  'svix-timestamp'?: string | string[];
  'svix-signature'?: string | string[];
}

const MAX_TIMESTAMP_DRIFT_SECONDS = 300; // 5-minute replay window

function headerStr(val: string | string[] | undefined): string {
  return (Array.isArray(val) ? val[0] : val ?? '').trim();
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Computes QHRM standard HMAC-SHA256 webhook signature over `${timestamp}.${rawBody}`.
 */
export function computeEmailWebhookSignature(
  rawBody: string | Buffer,
  timestampSeconds: number,
  secret: string,
): string {
  const payload = `${timestampSeconds}.${Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody}`;
  return `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`;
}

/**
 * Verifies inbound Email Delivery/Bounce Webhooks cryptographically with replay protection:
 * 1. Resend / Svix format: `svix-id`, `svix-timestamp`, `svix-signature` (`v1,<base64>`)
 *    signed with `HMAC-SHA256(base64_decode(secret_without_whsec_), "${svix_id}.${svix_timestamp}.${rawBody}")`.
 * 2. Standard QHRM HMAC format: `x-webhook-timestamp`, `x-webhook-signature` (`sha256=<hex>`)
 *    signed with `HMAC-SHA256(secret, "${timestamp}.${rawBody}")`.
 */
export function verifyEmailWebhookSignature(params: {
  rawBody: string | Buffer;
  headers: WebhookVerifyHeaders;
  secret: string;
  nowMs?: number;
}): { valid: true; format: 'svix' | 'hmac' } | { valid: false; reason: string } {
  const { rawBody, headers, secret } = params;
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);

  if (!secret || secret.trim().length < 8) {
    return { valid: false, reason: 'EMAIL_WEBHOOK_SECRET chưa được cấu hình hợp lệ.' };
  }

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;

  // Path 1: Resend / Svix signed webhooks
  const svixId = headerStr(headers['svix-id']);
  const svixTs = headerStr(headers['svix-timestamp']);
  const svixSig = headerStr(headers['svix-signature']);

  if (svixId || svixTs || svixSig) {
    if (!svixId || !svixTs || !svixSig) {
      return { valid: false, reason: 'Thiếu header Svix (svix-id / svix-timestamp / svix-signature).' };
    }
    const tsNum = Number(svixTs);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_TIMESTAMP_DRIFT_SECONDS) {
      return { valid: false, reason: 'Webhook timestamp vượt quá cửa sổ chống replay (5 phút).' };
    }

    const keyBytes = secret.startsWith('whsec_')
      ? Buffer.from(secret.slice(6), 'base64')
      : Buffer.from(secret, 'utf8');
    const expectedB64 = createHmac('sha256', keyBytes)
      .update(`${svixId}.${svixTs}.${bodyStr}`)
      .digest('base64');

    const candidates = svixSig
      .split(/\s+/)
      .map((part) => part.trim())
      .filter((part) => part.startsWith('v1,'))
      .map((part) => part.slice(3));

    for (const candidate of candidates) {
      if (safeEqualString(expectedB64, candidate)) {
        return { valid: true, format: 'svix' };
      }
    }
    return { valid: false, reason: 'Chữ ký Svix/Resend webhook không hợp lệ.' };
  }

  // Path 2: Standard QHRM HMAC-SHA256 webhook
  const tsHeader = headerStr(headers['x-webhook-timestamp']);
  const sigHeader = headerStr(headers['x-webhook-signature']);
  if (!tsHeader || !sigHeader) {
    return { valid: false, reason: 'Thiếu chữ ký xác thực webhook (x-webhook-signature / svix-signature).' };
  }

  const tsNum = Number(tsHeader);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_TIMESTAMP_DRIFT_SECONDS) {
    return { valid: false, reason: 'Webhook timestamp vượt quá cửa sổ chống replay (5 phút).' };
  }

  const expected = computeEmailWebhookSignature(bodyStr, tsNum, secret);
  if (!safeEqualString(expected, sigHeader)) {
    return { valid: false, reason: 'Chữ ký HMAC webhook không khớp.' };
  }

  return { valid: true, format: 'hmac' };
}
