import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  computeEmailWebhookSignature,
  verifyEmailWebhookSignature,
} from './email-webhook-verifier';

describe('Cryptographic Email Webhook Verifier (HMAC + Svix/Resend + Replay Guard)', () => {
  const rawBody = JSON.stringify({
    enterpriseId: '11111111-1111-4111-8111-111111111111',
    messageId: 'msg-123',
    event: 'BOUNCED',
    reason: '550 User unknown',
  });

  it('verifies valid QHRM HMAC-SHA256 webhook signatures and rejects tampered or stale requests', () => {
    const secret = 'qhrm_prod_webhook_secret_2027';
    const nowMs = 1_800_000_000_000;
    const ts = Math.floor(nowMs / 1000);
    const sig = computeEmailWebhookSignature(rawBody, ts, secret);

    expect(
      verifyEmailWebhookSignature({
        rawBody,
        headers: { 'x-webhook-timestamp': String(ts), 'x-webhook-signature': sig },
        secret,
        nowMs,
      }),
    ).toEqual({ valid: true, format: 'hmac' });

    // Tampered body
    expect(
      verifyEmailWebhookSignature({
        rawBody: rawBody + ' ',
        headers: { 'x-webhook-timestamp': String(ts), 'x-webhook-signature': sig },
        secret,
        nowMs,
      }).valid,
    ).toBe(false);

    // Replayed (> 5 minutes old)
    expect(
      verifyEmailWebhookSignature({
        rawBody,
        headers: { 'x-webhook-timestamp': String(ts - 600), 'x-webhook-signature': sig },
        secret,
        nowMs,
      }).valid,
    ).toBe(false);
  });

  it('verifies Resend / Svix v1 webhook signatures with whsec_ base64 secret', () => {
    const rawSecretBytes = Buffer.from('super-secret-resend-signing-key-32b');
    const whsec = `whsec_${rawSecretBytes.toString('base64')}`;
    const nowMs = 1_800_000_000_000;
    const ts = String(Math.floor(nowMs / 1000));
    const svixId = 'msg_2abc123';
    const sigB64 = createHmac('sha256', rawSecretBytes)
      .update(`${svixId}.${ts}.${rawBody}`)
      .digest('base64');

    expect(
      verifyEmailWebhookSignature({
        rawBody,
        headers: {
          'svix-id': svixId,
          'svix-timestamp': ts,
          'svix-signature': `v1,${sigB64}`,
        },
        secret: whsec,
        nowMs,
      }),
    ).toEqual({ valid: true, format: 'svix' });

    expect(
      verifyEmailWebhookSignature({
        rawBody,
        headers: {},
        secret: whsec,
        nowMs,
      }).valid,
    ).toBe(false);
  });
});
