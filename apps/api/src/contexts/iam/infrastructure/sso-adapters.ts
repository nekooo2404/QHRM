import { randomUUID } from 'node:crypto';
import type { EntitlementSnapshot, HrmIdentityEventPayload } from '@qhrm/shared';
import type {
  SsoAccessRequestInput,
  SsoIntegrationPort,
  SsoPushResult,
} from '../application/sso-integration.port';
import { computeHrmSignature } from '../domain/sso-hmac';

/**
 * Live adapter speaking the exact HTTP + HMAC + OAuth2 contract of D:\hoapuiii\Code\SSO
 * (HrmSyncController & SiloEntitlementController), hardened with outbound timeouts & token cache.
 */
export class LiveSsoAdapter implements SsoIntegrationPort {
  readonly mode = 'live' as const;
  private cachedToken: { token: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: {
      baseUrl: string;
      hmacSecret: string;
      oauthTokenUrl: string;
      oauthClientId: string;
      oauthClientSecret: string;
    },
  ) {}

  private async getPlatformBearerToken(): Promise<string> {
    if (this.cachedToken && this.cachedToken.expiresAt > Date.now() + 30_000) {
      return this.cachedToken.token;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.config.oauthClientId,
      client_secret: this.config.oauthClientSecret,
      scope: 'hrm:sync',
    });
    const res = await fetch(this.config.oauthTokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      throw new Error(`SSO OAuth token fetch failed (${res.status})`);
    }
    const json = (await res.json()) as { access_token: string; expires_in?: number };
    const ttlMs = Math.max(60, (json.expires_in ?? 300) - 30) * 1000;
    this.cachedToken = { token: json.access_token, expiresAt: Date.now() + ttlMs };
    return json.access_token;
  }

  async pushIdentityEvent(
    payload: HrmIdentityEventPayload,
    idempotencyKey: string,
    hmacSecretOverride?: string,
  ): Promise<SsoPushResult> {
    const rawBody = JSON.stringify(payload);
    const signature = computeHrmSignature(rawBody, hmacSecretOverride ?? this.config.hmacSecret);
    const token = await this.getPlatformBearerToken();

    const res = await fetch(`${this.config.baseUrl}/api/v1/hrm/identity-events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-HRM-Signature': signature,
        'Idempotency-Key': idempotencyKey,
      },
      body: rawBody,
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('Retry-After') ?? '30');
      return { outcome: 'THROTTLED', retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : 30 };
    }
    if (!res.ok) {
      return { outcome: 'FAILED', error: `HTTP ${res.status}: ${await res.text()}` };
    }
    const data = (await res.json()) as { outcome?: string };
    return {
      outcome: data.outcome === 'IGNORED_STALE' ? 'IGNORED_STALE' : 'PROCESSED',
    };
  }

  async fetchEntitlementSnapshot(tenantSlug: string, productCode: string): Promise<EntitlementSnapshot> {
    const rawBody = JSON.stringify({ tenantSlug, productCode });
    const signature = computeHrmSignature(rawBody, this.config.hmacSecret);
    const token = await this.getPlatformBearerToken();

    const res = await fetch(`${this.config.baseUrl}/api/v1/hrm/entitlements/snapshot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-HRM-Signature': signature,
        'Idempotency-Key': `snap-${tenantSlug}-${Date.now()}`,
      },
      body: rawBody,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      throw new Error(`SSO Entitlement Snapshot failed (${res.status})`);
    }
    return (await res.json()) as EntitlementSnapshot;
  }

  async submitAccessRequest(input: SsoAccessRequestInput): Promise<{ id: string; status: string }> {
    const rawBody = JSON.stringify(input);
    const signature = computeHrmSignature(rawBody, this.config.hmacSecret);
    const token = await this.getPlatformBearerToken();

    const res = await fetch(`${this.config.baseUrl}/api/v1/hrm/entitlements/access-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-HRM-Signature': signature,
        'Idempotency-Key': `ar-${randomUUID()}`,
      },
      body: rawBody,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      throw new Error(`SSO Access Request failed (${res.status})`);
    }
    return (await res.json()) as { id: string; status: string };
  }
}

export class LocalDevSsoAdapter implements SsoIntegrationPort {
  readonly mode = 'local' as const;
  private readonly deliveredLog: HrmIdentityEventPayload[] = [];

  async pushIdentityEvent(
    payload: HrmIdentityEventPayload,
    _idempotencyKey: string,
    _hmacSecretOverride?: string,
  ): Promise<SsoPushResult> {
    this.deliveredLog.push(payload);
    return { outcome: 'PROCESSED' };
  }

  async fetchEntitlementSnapshot(tenantSlug: string, productCode: string): Promise<EntitlementSnapshot> {
    const isStarter = tenantSlug === 'saigon-coffee';
    return {
      tenantSlug,
      productCode,
      governanceMode: isStarter ? 'SINGLE_APP_OWNER' : 'MULTI_APP_DELEGATED',
      subscriptionState: 'ACTIVE',
      seatLimit: isStarter ? 30 : 250,
      activeSeats: isStarter ? 5 : 12,
      expiresAt: '2027-12-31T23:59:59.000Z',
      graceEndsAt: '2028-01-07T23:59:59.000Z',
      allowedModules: isStarter
        ? ['CORE_HR', 'ATTENDANCE_LEAVE']
        : ['CORE_HR', 'ATTENDANCE_LEAVE', 'PAYROLL', 'MULTI_ENTITY'],
      allowedEmailDomains: isStarter ? ['saigoncoffee.vn'] : ['qtsgroup.vn', 'qtstech.vn', 'qtsretail.vn'],
    };
  }

  async submitAccessRequest(_input: SsoAccessRequestInput): Promise<{ id: string; status: string }> {
    return { id: randomUUID(), status: 'SUBMITTED' };
  }

  getDeliveredEvents(): readonly HrmIdentityEventPayload[] {
    return this.deliveredLog;
  }
}
