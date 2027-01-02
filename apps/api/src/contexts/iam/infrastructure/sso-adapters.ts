import { randomUUID } from 'node:crypto';
import type {
  EntitlementSnapshot,
  HrmIdentityEventPayload,
  HrmIdentityEventType,
  HrmModuleCode,
  SubscriptionState,
} from '@qhrm/shared';
import type {
  SsoAccessRequestInput,
  SsoIntegrationPort,
  SsoPushResult,
} from '../application/sso-integration.port';
import { computeHrmSignature } from '../domain/sso-hmac';

export type SsoHrmEventType =
  | 'USER_CREATED'
  | 'USER_UPDATED'
  | 'USER_DISABLED'
  | 'USER_ENABLED'
  | 'USER_DELETED';

export interface SsoInboundIdentityEventPayload {
  operationId: string;
  tenantSlug: string;
  employeeCode: string;
  sourceVersion: number;
  eventType: SsoHrmEventType;
  email: string;
  firstName: string;
  lastName: string;
}

export interface SsoOwnershipSnapshot {
  companyOwnerEmail?: string;
  companyOwnerSubject?: string;
  companyOwnerFullName?: string;
  appAdminEmails: string[];
}

export interface ParsedSiloSnapshot {
  entitlement: EntitlementSnapshot;
  ownership: SsoOwnershipSnapshot;
}

const VALID_MODULES: ReadonlySet<string> = new Set<HrmModuleCode>([
  'CORE_HR',
  'ATTENDANCE_LEAVE',
  'PAYROLL',
  'MULTI_ENTITY',
]);

/**
 * Pure Anti-Corruption Layer mapping QHRM domain event names to QTS SSO `HrmEventType`
 * (`D:\Projects\SSO\...\HrmEventType.java`).
 */
export function mapQhrmEventToSsoPayload(
  payload: HrmIdentityEventPayload,
): SsoInboundIdentityEventPayload {
  const mapEvent = (t: HrmIdentityEventType): SsoHrmEventType => {
    switch (t) {
      case 'EMPLOYEE_CREATED':
        return 'USER_CREATED';
      case 'EMPLOYEE_UPDATED':
        return 'USER_UPDATED';
      case 'EMPLOYEE_TERMINATED':
        return 'USER_DISABLED';
      case 'EMPLOYEE_REACTIVATED':
        return 'USER_ENABLED';
    }
  };

  return {
    operationId: payload.operationId,
    tenantSlug: payload.tenantSlug,
    employeeCode: payload.employeeCode,
    sourceVersion: payload.sourceVersion,
    eventType: mapEvent(payload.eventType),
    email: payload.email,
    firstName: payload.firstName,
    lastName: payload.lastName,
  };
}

function normalizeSubscriptionState(raw: unknown, productEnabled = true): SubscriptionState {
  if (!productEnabled) return 'SUSPENDED';
  const upper = String(raw ?? 'ACTIVE').trim().toUpperCase();
  if (upper === 'ACTIVE' || upper === 'GRACE_PERIOD' || upper === 'READ_ONLY' || upper === 'SUSPENDED') {
    return upper;
  }
  if (upper === 'EXPIRED') return 'READ_ONLY';
  return 'ACTIVE';
}

function normalizeModules(raw: unknown): HrmModuleCode[] {
  if (!Array.isArray(raw)) return ['CORE_HR', 'ATTENDANCE_LEAVE'];
  const filtered = raw
    .map((m) => String(m).trim().toUpperCase())
    .filter((m): m is HrmModuleCode => VALID_MODULES.has(m));
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ['CORE_HR'];
}

/**
 * Pure Anti-Corruption Layer parsing QTS SSO's nested `SiloEntitlementSnapshotResponse`
 * (or legacy flat `EntitlementSnapshot`) into QHRM's canonical `EntitlementSnapshot` +
 * authoritative `Company Owner` / `App Admin` ownership metadata.
 */
export function mapSiloSnapshotToEntitlement(
  raw: Record<string, unknown>,
  fallbackTenantSlug: string,
  fallbackProductCode = 'hrm',
): ParsedSiloSnapshot {
  const commercial =
    raw.commercial && typeof raw.commercial === 'object'
      ? (raw.commercial as Record<string, unknown>)
      : null;

  const productEnabled = raw.productEnabled === undefined ? true : Boolean(raw.productEnabled);
  const nowIso = new Date(Date.now() + 365 * 86_400_000).toISOString();
  const graceFallbackIso = new Date(Date.now() + 372 * 86_400_000).toISOString();

  const expiresAt = String(commercial?.expiresAt ?? raw.expiresAt ?? nowIso);
  const graceEndsAt = String(commercial?.graceEndsAt ?? raw.graceEndsAt ?? graceFallbackIso);
  const rawDomains = commercial?.allowedEmailDomains ?? raw.allowedEmailDomains;
  const allowedEmailDomains = Array.isArray(rawDomains)
    ? rawDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
    : [];

  const entitlement: EntitlementSnapshot = {
    tenantSlug: String(raw.tenantSlug ?? fallbackTenantSlug).trim().toLowerCase(),
    productCode: String(raw.productCode ?? fallbackProductCode).trim().toLowerCase(),
    governanceMode:
      String(raw.governanceMode ?? 'SINGLE_APP_OWNER') === 'MULTI_APP_DELEGATED'
        ? 'MULTI_APP_DELEGATED'
        : 'SINGLE_APP_OWNER',
    subscriptionState: normalizeSubscriptionState(
      commercial?.commercialStatus ?? raw.subscriptionState,
      productEnabled,
    ),
    seatLimit: Number(commercial?.seatLimit ?? raw.seatLimit ?? 100) || 100,
    activeSeats: Number(commercial?.activeSeats ?? raw.activeSeats ?? 0) || 0,
    expiresAt,
    graceEndsAt,
    allowedModules: normalizeModules(raw.enabledModules ?? raw.allowedModules),
    allowedEmailDomains,
  };

  const ownerObj =
    raw.companyOwner && typeof raw.companyOwner === 'object'
      ? (raw.companyOwner as Record<string, unknown>)
      : null;
  const adminList = Array.isArray(raw.effectiveAppAdmins)
    ? (raw.effectiveAppAdmins as Array<Record<string, unknown>>)
    : [];

  const appAdminEmails = Array.from(
    new Set(
      adminList
        .map((a) => String(a?.email ?? '').trim().toLowerCase())
        .filter(Boolean),
    ),
  );

  const ownership: SsoOwnershipSnapshot = {
    companyOwnerEmail: ownerObj?.email ? String(ownerObj.email).trim().toLowerCase() : undefined,
    companyOwnerSubject: ownerObj?.subject ? String(ownerObj.subject).trim() : undefined,
    companyOwnerFullName: ownerObj?.fullName ? String(ownerObj.fullName).trim() : undefined,
    appAdminEmails,
  };

  return { entitlement, ownership };
}

/**
 * Live adapter speaking the exact HTTP + HMAC + Platform OAuth2 contract of QTS SSO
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
    const ssoPayload = mapQhrmEventToSsoPayload(payload);
    const rawBody = JSON.stringify(ssoPayload);
    const signature = computeHrmSignature(rawBody, hmacSecretOverride ?? this.config.hmacSecret);
    const token = await this.getPlatformBearerToken();

    const res = await fetch(`${this.config.baseUrl}/api/v1/hrm/identity-events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-HRM-Signature': `sha256=${signature}`,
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
    const parsed = await this.fetchFullSiloSnapshot(tenantSlug, productCode);
    return parsed.entitlement;
  }

  async fetchFullSiloSnapshot(tenantSlug: string, productCode: string): Promise<ParsedSiloSnapshot> {
    const normalizedProduct = productCode.trim().toLowerCase();
    const rawBody = JSON.stringify({ tenantSlug, productCode: normalizedProduct });
    const signature = computeHrmSignature(rawBody, this.config.hmacSecret);
    const token = await this.getPlatformBearerToken();

    const res = await fetch(`${this.config.baseUrl}/api/v1/hrm/entitlements/snapshot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-HRM-Signature': `sha256=${signature}`,
        'Idempotency-Key': `snap-${tenantSlug}-${Date.now()}`,
      },
      body: rawBody,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      throw new Error(`SSO Entitlement Snapshot failed (${res.status})`);
    }
    const rawJson = (await res.json()) as Record<string, unknown>;
    return mapSiloSnapshotToEntitlement(rawJson, tenantSlug, normalizedProduct);
  }

  async submitAccessRequest(input: SsoAccessRequestInput): Promise<{ id: string; status: string }> {
    const ssoBody = {
      tenantSlug: input.tenantSlug,
      requesterEmail: input.requesterEmail,
      productCode: (process.env.SSO_PRODUCT_CODE ?? 'hrm').trim().toLowerCase(),
      moduleCode: input.moduleCode,
      featureCode: input.action,
      reason: input.reason,
    };
    const rawBody = JSON.stringify(ssoBody);
    const signature = computeHrmSignature(rawBody, this.config.hmacSecret);
    const token = await this.getPlatformBearerToken();

    const res = await fetch(`${this.config.baseUrl}/api/v1/hrm/entitlements/access-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-HRM-Signature': `sha256=${signature}`,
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
      productCode: productCode.trim().toLowerCase(),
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
