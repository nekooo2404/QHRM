import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import {
  createRemoteJWKSet,
  decodeJwt,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import type { RequestContextActor } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { enterprises } from '../../../infrastructure/db/schema';
import { ActorResolverService } from './actor-resolver.service';

export const IS_PUBLIC_KEY = 'qhrm_is_public';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const CurrentActor = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestContextActor => {
    const req = ctx.switchToHttp().getRequest<{ actor?: RequestContextActor }>();
    if (!req.actor) {
      throw new UnauthorizedException('Thiếu phiên xác thực người dùng (RequestContextActor).');
    }
    return req.actor;
  },
);

export interface OidcJwtVerificationConfig {
  issuer: string;
  audience?: string;
  jwksUrl?: string;
  keyResolver?: JWTVerifyGetKey;
}

export interface VerifiedOidcClaims {
  sub: string;
  email: string;
  displayName?: string;
  firstName?: string;
  lastName?: string;
  tenantSlug?: string;
  roles: string[];
  isCompanyOwner: boolean;
  isAppAdmin: boolean;
  raw: JWTPayload;
}

const OWNER_ROLE_NAMES = new Set([
  'COMPANY_OWNER',
  'TENANT_ADMIN',
  'OWNER',
  'GLOBAL_ADMIN',
  'QHRM_OWNER',
  'HRM_OWNER',
]);

export function extractRealmSlugFromIssuer(issuer: unknown): string | undefined {
  if (typeof issuer !== 'string') return undefined;
  const match = issuer.match(/\/realms\/([^/?#]+)/i);
  const slug = match?.[1]?.trim().toLowerCase();
  if (!slug || slug === 'platform' || slug === 'master') return undefined;
  return slug;
}

function parseProductListClaim(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,\s]+/)
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

/**
 * Cryptographically verifies a Keycloak / Enterprise SSO OIDC Bearer JWT
 * against the remote JWKS endpoint (or injected keyResolver in tests),
 * validating signature, `iss`, `aud`, `exp`, and extracting `email`, `tenant_slug`,
 * `is_company_owner`, and `app_admin_products` claims.
 */
export async function verifyKeycloakOidcJwt(
  token: string,
  config: OidcJwtVerificationConfig,
): Promise<VerifiedOidcClaims> {
  const resolver =
    config.keyResolver ??
    createRemoteJWKSet(
      new URL(config.jwksUrl ?? `${config.issuer.replace(/\/$/, '')}/protocol/openid-connect/certs`),
      { timeoutDuration: 5_000, cooldownDuration: 30_000 },
    );

  const { payload } = await jwtVerify(token, resolver, {
    issuer: config.issuer,
    ...(config.audience ? { audience: config.audience } : {}),
  });

  const email = String(payload.email ?? payload.preferred_username ?? '').trim().toLowerCase();
  if (!email) {
    throw new UnauthorizedException('JWT từ SSO thiếu claim email / preferred_username.');
  }

  const tenantSlug =
    typeof payload.tenant_slug === 'string' && payload.tenant_slug.trim()
      ? payload.tenant_slug.trim().toLowerCase()
      : typeof payload.tenantSlug === 'string' && payload.tenantSlug.trim()
        ? payload.tenantSlug.trim().toLowerCase()
        : extractRealmSlugFromIssuer(payload.iss);

  const realmRoles =
    typeof payload.realm_access === 'object' &&
    payload.realm_access !== null &&
    Array.isArray((payload.realm_access as { roles?: unknown }).roles)
      ? ((payload.realm_access as { roles: string[] }).roles ?? [])
      : [];

  const resourceRoles: string[] = [];
  if (typeof payload.resource_access === 'object' && payload.resource_access !== null) {
    const resourceMap = payload.resource_access as Record<string, { roles?: unknown }>;
    const allowedClientKeys = new Set(
      [config.audience, process.env.SSO_OAUTH_CLIENT_ID, process.env.SSO_OIDC_AUDIENCE, 'qts-hrm-prod', 'qhrm']
        .filter((k): k is string => Boolean(k && k.trim()))
        .map((k) => k.trim()),
    );
    for (const [clientKey, entry] of Object.entries(resourceMap)) {
      if (!allowedClientKeys.has(clientKey)) continue;
      if (entry && Array.isArray(entry.roles)) {
        for (const role of entry.roles) {
          if (typeof role === 'string') resourceRoles.push(role);
        }
      }
    }
  }

  const allRoles = Array.from(new Set([...realmRoles, ...resourceRoles]));
  const hasOwnerRole = allRoles.some((r) => OWNER_ROLE_NAMES.has(r.trim().toUpperCase()));
  const explicitOwnerClaim =
    payload.is_company_owner === true ||
    payload.is_company_owner === 'true' ||
    payload.isCompanyOwner === true ||
    payload.isCompanyOwner === 'true' ||
    String(payload.persona ?? '').toUpperCase() === 'COMPANY_OWNER';

  const appAdminProducts = parseProductListClaim(
    payload.app_admin_products ?? payload.appAdminProducts,
  );
  const productCode = (process.env.SSO_PRODUCT_CODE ?? 'hrm').trim().toLowerCase();
  const isAppAdmin =
    appAdminProducts.includes(productCode) ||
    appAdminProducts.includes('hrm') ||
    appAdminProducts.includes('qhrm');

  return {
    sub: String(payload.sub ?? email),
    email,
    displayName: typeof payload.name === 'string' ? payload.name.trim() : undefined,
    firstName: typeof payload.given_name === 'string' ? payload.given_name.trim() : undefined,
    lastName: typeof payload.family_name === 'string' ? payload.family_name.trim() : undefined,
    tenantSlug,
    roles: allRoles,
    isCompanyOwner: hasOwnerRole || explicitOwnerClaim,
    isAppAdmin,
    raw: payload,
  };
}

interface TenantOidcTrustConfig {
  issuer: string;
  audience?: string;
  jwksUrl: string;
  expiresAt: number;
}

/**
 * Production-grade Multi-Tenant NestJS Auth Guard:
 * - Resolves the trusted OIDC issuer, audience, and JWKS URL dynamically per Enterprise
 *   from PostgreSQL `enterprises` (with 60s cache + single-tenant env fallback).
 * - Never trusts unverified issuer strings: only issuers registered in `enterprises` or
 *   configured `SSO_OIDC_ISSUER` are accepted for cryptographic JWKS signature verification.
 * - Attaches resolved `RequestContextActor` onto `req.actor` for downstream use cases.
 */
@Injectable()
export class OidcJwtAuthGuard implements CanActivate {
  private readonly jwksCache = new Map<string, JWTVerifyGetKey>();
  private readonly tenantConfigCache = new Map<string, TenantOidcTrustConfig>();

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Optional() @Inject(DatabaseService) private readonly dbService?: DatabaseService,
  ) {
    if (process.env.NODE_ENV === 'production' && (process.env.SSO_MODE ?? 'local') !== 'live') {
      throw new Error(
        'FATAL SECURITY MISCONFIGURATION: NODE_ENV=production strictly requires SSO_MODE=live with Keycloak OIDC JWKS verification.',
      );
    }
  }

  private getJwksResolver(jwksUrl: string): JWTVerifyGetKey {
    let resolver = this.jwksCache.get(jwksUrl);
    if (!resolver) {
      resolver = createRemoteJWKSet(new URL(jwksUrl), {
        timeoutDuration: 5_000,
        cooldownDuration: 30_000,
      });
      this.jwksCache.set(jwksUrl, resolver);
    }
    return resolver;
  }

  private async resolveTrustedOidcConfig(token: string): Promise<{
    issuer: string;
    audience?: string;
    jwksUrl: string;
  }> {
    const defaultIssuer = (
      process.env.SSO_OIDC_ISSUER ?? 'https://sso.qtsgroup.vn/realms/platform'
    ).replace(/\/$/, '');
    const defaultJwks =
      process.env.SSO_JWKS_URL ?? `${defaultIssuer}/protocol/openid-connect/certs`;
    const defaultAudience = process.env.SSO_OIDC_AUDIENCE || undefined;

    let hintedSlug: string | undefined;
    try {
      const unverified = decodeJwt(token);
      hintedSlug =
        (typeof unverified.tenant_slug === 'string' && unverified.tenant_slug.trim().toLowerCase()) ||
        extractRealmSlugFromIssuer(unverified.iss);
    } catch {
      return { issuer: defaultIssuer, audience: defaultAudience, jwksUrl: defaultJwks };
    }

    if (!hintedSlug || !this.dbService) {
      return { issuer: defaultIssuer, audience: defaultAudience, jwksUrl: defaultJwks };
    }

    const cached = this.tenantConfigCache.get(hintedSlug);
    if (cached && cached.expiresAt > Date.now()) {
      return { issuer: cached.issuer, audience: cached.audience, jwksUrl: cached.jwksUrl };
    }

    const ent = await this.dbService.withPlatformRead(async (db) => {
      const [row] = await db
        .select({
          slug: enterprises.slug,
          oidcIssuerUrl: enterprises.oidcIssuerUrl,
          oidcClientId: enterprises.oidcClientId,
          oidcJwksUrl: enterprises.oidcJwksUrl,
        })
        .from(enterprises)
        .where(eq(enterprises.slug, hintedSlug!))
        .limit(1);
      return row ?? null;
    });

    if (ent?.oidcIssuerUrl) {
      const issuer = ent.oidcIssuerUrl.replace(/\/$/, '');
      const jwksUrl = ent.oidcJwksUrl || `${issuer}/protocol/openid-connect/certs`;
      const audience = ent.oidcClientId || `${ent.slug}-hrm-prod`;
      this.tenantConfigCache.set(hintedSlug, {
        issuer,
        audience,
        jwksUrl,
        expiresAt: Date.now() + 60_000,
      });
      return { issuer, audience, jwksUrl };
    }

    return { issuer: defaultIssuer, audience: defaultAudience, jwksUrl: defaultJwks };
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      actor?: RequestContextActor;
    }>();

    const ssoMode = process.env.SSO_MODE ?? 'local';
    if (process.env.NODE_ENV === 'production' && ssoMode !== 'live') {
      throw new UnauthorizedException('Local demo authentication is strictly forbidden in production.');
    }

    if (ssoMode === 'live') {
      const authHeader = String(req.headers['authorization'] ?? '');
      if (!authHeader.startsWith('Bearer ')) {
        throw new UnauthorizedException('Yêu cầu Bearer JWT hợp lệ từ Enterprise SSO (Keycloak OIDC).');
      }
      const token = authHeader.slice(7).trim();

      try {
        const trust = await this.resolveTrustedOidcConfig(token);
        const verified = await verifyKeycloakOidcJwt(token, {
          issuer: trust.issuer,
          audience: trust.audience,
          jwksUrl: trust.jwksUrl,
          keyResolver: this.getJwksResolver(trust.jwksUrl),
        });
        req.actor = await this.actorResolver.resolveActorFromVerifiedIdentity({
          email: verified.email,
          ssoSubject: verified.sub,
          displayName: verified.displayName,
          firstName: verified.firstName,
          lastName: verified.lastName,
          expectedTenantSlug: verified.tenantSlug,
          isCompanyOwner: verified.isCompanyOwner,
          isAppAdmin: verified.isAppAdmin,
          requestedEntityId: req.headers['x-legal-entity-id']
            ? String(req.headers['x-legal-entity-id'])
            : undefined,
        });
        return true;
      } catch (err) {
        if (err instanceof UnauthorizedException) throw err;
        throw new UnauthorizedException(
          `Xác thực chữ ký JWT qua Keycloak JWKS thất bại: ${err instanceof Error ? err.message : 'invalid token'}`,
        );
      }
    }

    // Non-production standalone local dev mode
    req.actor = await this.actorResolver.resolveActor(req.headers);
    return true;
  }
}
