import { createHash } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import {
  derivePkceChallenge,
  deriveSessionKey,
  findCookieChunkNames,
  generatePkceVerifier,
  generateRandomState,
  joinCookieChunks,
  sanitizeReturnTo,
  sealEncryptedPayload,
  splitCookieChunks,
  unsealEncryptedPayload,
} from '@qhrm/shared';

export {
  derivePkceChallenge,
  generatePkceVerifier,
  generateRandomState,
  sanitizeReturnTo,
};

export const OIDC_TX_COOKIE = 'qhrm_oidc_tx';
export const SESSION_COOKIE = 'qhrm_session';
export const LAST_TENANT_COOKIE = 'qhrm_last_tenant';

const SAFE_TENANT_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function sanitizeTenantSlug(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned === 'platform' || cleaned === 'master') return null;
  return SAFE_TENANT_SLUG_RE.test(cleaned) ? cleaned : null;
}

export interface OidcTxPayload {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  tenantSlug?: string;
  createdAt: number;
}

export interface OidcSessionPayload {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt: number; // epoch ms
  email: string;
  displayName: string;
  tenantSlug?: string;
}

export interface ResolvedOidcConfig {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  endSessionEndpoint: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  postLogoutRedirectUri: string;
  tenantSlug?: string;
}

export function getAuthMode(): 'oidc' | 'local' {
  if (process.env.NODE_ENV === 'production') {
    return 'oidc';
  }
  return process.env.NEXT_PUBLIC_AUTH_MODE === 'oidc' ? 'oidc' : 'local';
}

export function getInternalApiBase(): string {
  return (process.env.INTERNAL_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:4100').replace(
    /\/$/,
    '',
  );
}

export function getSsoPortalUrl(): string {
  const configured = process.env.SSO_BASE_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  const issuer = process.env.OIDC_ISSUER?.trim();
  if (issuer) {
    try {
      return new URL(issuer).origin;
    } catch {
      // fall through
    }
  }
  return 'https://sso.qtsgroup.vn';
}

export const DEFAULT_PRODUCTION_APP_URL = 'https://hrm.qtsgroup.vn';

export function getPublicAppOrigin(req?: {
  headers: { get(name: string): string | null };
  nextUrl: { origin: string };
}): string {
  const configured = (process.env.APP_PUBLIC_URL ?? process.env.NEXT_PUBLIC_APP_URL)?.trim();
  if (configured) {
    return configured.replace(/\/$/, '');
  }
  if (req) {
    const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
    const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
    if (forwardedHost) {
      return `${forwardedProto}://${forwardedHost}`.replace(/\/$/, '');
    }
    return req.nextUrl.origin.replace(/\/$/, '');
  }
  return process.env.NODE_ENV === 'production' ? DEFAULT_PRODUCTION_APP_URL : 'http://localhost:3100';
}

function extractSlugFromIssuer(issuer: string): string | undefined {
  const match = issuer.match(/\/realms\/([^/?#]+)/i);
  const slug = match?.[1]?.trim().toLowerCase();
  if (!slug || slug === 'platform' || slug === 'master') return undefined;
  return slug;
}

export function getOidcConfig(req?: {
  headers: { get(name: string): string | null };
  nextUrl: { origin: string };
}): ResolvedOidcConfig {
  const appOrigin = getPublicAppOrigin(req);
  const issuer = (process.env.OIDC_ISSUER ?? 'https://sso.qtsgroup.vn/realms/platform').replace(/\/$/, '');
  const clientId = process.env.OIDC_CLIENT_ID ?? 'qts-hrm-prod';
  const clientSecret = process.env.OIDC_CLIENT_SECRET ?? '';
  const redirectUri = process.env.OIDC_REDIRECT_URI ?? `${appOrigin}/api/auth/callback`;
  const postLogoutRedirectUri = process.env.OIDC_POST_LOGOUT_URI ?? `${appOrigin}/login`;
  return {
    issuer,
    authorizationEndpoint: `${issuer}/protocol/openid-connect/auth`,
    tokenEndpoint: `${issuer}/protocol/openid-connect/token`,
    endSessionEndpoint: `${issuer}/protocol/openid-connect/logout`,
    clientId,
    clientSecret,
    redirectUri,
    postLogoutRedirectUri,
    tenantSlug: extractSlugFromIssuer(issuer),
  };
}

function getInternalWebSecretHeader(): string {
  const raw =
    process.env.INTERNAL_WEB_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    'qhrm-local-dev-internal-web-secret';
  return createHash('sha256').update(`qhrm-internal-web:${raw}`).digest('hex');
}

/**
 * Resolves tenant-specific OIDC issuer + client_id + Vault client_secret from QHRM API
 * for Multi-Tenant Realm-per-Tenant authentication, falling back gracefully to default env config.
 */
export async function resolveOidcConfigForTenant(
  rawTenantSlug: string | null | undefined,
  req?: {
    headers: { get(name: string): string | null };
    nextUrl: { origin: string };
  },
): Promise<ResolvedOidcConfig | null> {
  const fallback = getOidcConfig(req);
  const tenantSlug = sanitizeTenantSlug(rawTenantSlug);
  if (!tenantSlug) {
    return null;
  }

  try {
    const res = await fetch(
      `${getInternalApiBase()}/api/v1/internal/web/oidc-config?tenant=${encodeURIComponent(tenantSlug)}`,
      {
        headers: { 'x-internal-web-secret': getInternalWebSecretHeader() },
        cache: 'no-store',
        signal: AbortSignal.timeout(4_000),
      },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        found?: boolean;
        issuer?: string;
        clientId?: string;
        clientSecret?: string;
      };
      if (json.found && json.issuer && json.clientId) {
        const issuer = json.issuer.replace(/\/$/, '');
        const clientSecret =
          json.clientSecret ||
          (json.clientId === fallback.clientId ? fallback.clientSecret : '');
        return {
          issuer,
          authorizationEndpoint: `${issuer}/protocol/openid-connect/auth`,
          tokenEndpoint: `${issuer}/protocol/openid-connect/token`,
          endSessionEndpoint: `${issuer}/protocol/openid-connect/logout`,
          clientId: json.clientId,
          clientSecret,
          redirectUri: fallback.redirectUri,
          postLogoutRedirectUri: fallback.postLogoutRedirectUri,
          tenantSlug,
        };
      }
    }
  } catch {
    // Fall through to env fallback check below
  }

  // Fallback for the primary configured tenant (e.g., before migration backfill)
  if (fallback.tenantSlug && fallback.tenantSlug === tenantSlug) {
    return fallback;
  }
  return null;
}

function getSessionEncryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && (!secret || secret.length < 32)) {
    throw new Error('FATAL: SESSION_SECRET (>= 32 chars) is strictly required in production.');
  }
  return deriveSessionKey(secret || 'qhrm-local-dev-ephemeral-session-key-do-not-use-in-prod');
}

export function sealCookiePayload<T>(payload: T): string {
  return sealEncryptedPayload(payload, getSessionEncryptionKey());
}

export function unsealCookiePayload<T>(sealed: string | undefined): T | null {
  return unsealEncryptedPayload<T>(sealed, getSessionEncryptionKey());
}

export function readSessionCookie(req: NextRequest): OidcSessionPayload | null {
  const joined = joinCookieChunks(SESSION_COOKIE, req.cookies.getAll());
  return unsealCookiePayload<OidcSessionPayload>(joined);
}

export function writeSessionCookie(
  res: NextResponse,
  session: OidcSessionPayload,
  existingCookies: ReadonlyArray<{ name: string }> = [],
  maxAgeSeconds = 8 * 3600,
): void {
  const sealed = sealCookiePayload(session);
  const chunks = splitCookieChunks(SESSION_COOKIE, sealed);
  const nextNames = new Set(chunks.map((c) => c.name));
  for (const staleName of findCookieChunkNames(SESSION_COOKIE, existingCookies)) {
    if (!nextNames.has(staleName)) {
      res.cookies.delete(staleName);
    }
  }
  const opts = cookieSecurityOptions(maxAgeSeconds);
  for (const chunk of chunks) {
    res.cookies.set(chunk.name, chunk.value, opts);
  }
  if (session.tenantSlug) {
    res.cookies.set(LAST_TENANT_COOKIE, session.tenantSlug, cookieSecurityOptions(30 * 86_400));
  }
}

export function clearSessionCookie(
  res: NextResponse,
  existingCookies: ReadonlyArray<{ name: string }> = [],
): void {
  for (const name of findCookieChunkNames(SESSION_COOKIE, existingCookies)) {
    res.cookies.delete(name);
  }
}

export function decodeJwtClaimsUnverified(jwt: string): Record<string, unknown> {
  const parts = jwt.split('.');
  if (parts.length !== 3) return {};
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function exchangeAuthorizationCode(params: {
  code: string;
  codeVerifier: string;
  redirectUri?: string;
  tenantSlug?: string;
  req?: { headers: { get(name: string): string | null }; nextUrl: { origin: string } };
}): Promise<OidcSessionPayload> {
  const cfg =
    (await resolveOidcConfigForTenant(params.tenantSlug, params.req)) ?? getOidcConfig(params.req);
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: cfg.clientId,
    ...(cfg.clientSecret ? { client_secret: cfg.clientSecret } : {}),
    redirect_uri: params.redirectUri ?? cfg.redirectUri,
    code: params.code,
    code_verifier: params.codeVerifier,
  });

  const res = await fetch(cfg.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Keycloak OIDC token exchange failed (${res.status}): ${await res.text()}`);
  }

  const json = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    id_token?: string;
    expires_in?: number;
  };

  const claims = {
    ...decodeJwtClaimsUnverified(json.access_token),
    ...(json.id_token ? decodeJwtClaimsUnverified(json.id_token) : {}),
  };

  const email = String(claims.email ?? claims.preferred_username ?? '').trim().toLowerCase();
  const displayName = String(claims.name ?? email);
  const tenantSlug =
    sanitizeTenantSlug(
      typeof claims.tenant_slug === 'string'
        ? claims.tenant_slug
        : typeof claims.tenantSlug === 'string'
          ? claims.tenantSlug
          : params.tenantSlug ?? cfg.tenantSlug,
    ) ?? undefined;

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    idToken: json.id_token,
    expiresAt: Date.now() + Math.max(60, json.expires_in ?? 300) * 1000,
    email,
    displayName,
    tenantSlug,
  };
}

export async function refreshOidcSession(
  current: OidcSessionPayload,
): Promise<OidcSessionPayload | null> {
  if (!current.refreshToken) return null;
  const cfg = (await resolveOidcConfigForTenant(current.tenantSlug)) ?? getOidcConfig();
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: cfg.clientId,
    ...(cfg.clientSecret ? { client_secret: cfg.clientSecret } : {}),
    refresh_token: current.refreshToken,
  });

  try {
    const res = await fetch(cfg.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      id_token?: string;
      expires_in?: number;
    };
    return {
      ...current,
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? current.refreshToken,
      idToken: json.id_token ?? current.idToken,
      expiresAt: Date.now() + Math.max(60, json.expires_in ?? 300) * 1000,
    };
  } catch {
    return null;
  }
}

export function cookieSecurityOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}
