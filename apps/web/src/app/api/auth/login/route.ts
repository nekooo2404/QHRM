import { NextRequest, NextResponse } from 'next/server';
import {
  LAST_TENANT_COOKIE,
  OIDC_TX_COOKIE,
  cookieSecurityOptions,
  derivePkceChallenge,
  generatePkceVerifier,
  generateRandomState,
  getSsoPortalUrl,
  resolveOidcConfigForTenant,
  sanitizeReturnTo,
  sanitizeTenantSlug,
  sealCookiePayload,
  type OidcTxPayload,
} from '@/lib/oidc-server';

/**
 * Multi-Tenant OIDC Login Entrypoint (ADR-0005 Q1 & Q8):
 * - If `?tenant=<slug>` is supplied (e.g. 1-click launch from SSO Workspace Hub or returning
 *   handshake from SSO Unified Login) OR browser remembers `qhrm_last_tenant`, starts PKCE S256
 *   directly against that Enterprise's Keycloak Realm.
 * - Otherwise redirects seamlessly to QTS SSO Unified Login (`https://sso.qtsgroup.vn/?continue_app=hrm`)
 *   so users of ANY Enterprise (company domain OR `@gmail.com`) authenticate once and land
 *   straight back in QHRM without cluttering QHRM's single-button `/login` screen.
 */
export async function GET(req: NextRequest) {
  const returnTo = sanitizeReturnTo(req.nextUrl.searchParams.get('returnTo'));
  const forceSwitch = req.nextUrl.searchParams.get('switch') === '1';
  const queryTenant = sanitizeTenantSlug(req.nextUrl.searchParams.get('tenant'));
  const cookieTenant = forceSwitch
    ? null
    : sanitizeTenantSlug(req.cookies.get(LAST_TENANT_COOKIE)?.value);

  const requestedTenant = queryTenant ?? cookieTenant;
  const cfg = requestedTenant ? await resolveOidcConfigForTenant(requestedTenant, req) : null;

  if (!cfg) {
    const ssoPortal = new URL('/', getSsoPortalUrl());
    ssoPortal.searchParams.set('continue_app', 'hrm');
    if (returnTo && returnTo !== '/') {
      ssoPortal.searchParams.set('return_to', returnTo);
    }
    const res = NextResponse.redirect(ssoPortal.toString());
    if (forceSwitch || cookieTenant) {
      res.cookies.delete(LAST_TENANT_COOKIE);
    }
    return res;
  }

  const codeVerifier = generatePkceVerifier();
  const codeChallenge = derivePkceChallenge(codeVerifier);
  const state = generateRandomState();
  const nonce = generateRandomState();

  const authUrl = new URL(cfg.authorizationEndpoint);
  authUrl.searchParams.set('client_id', cfg.clientId);
  authUrl.searchParams.set('redirect_uri', cfg.redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid profile email');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  const txPayload: OidcTxPayload = {
    state,
    nonce,
    codeVerifier,
    returnTo,
    tenantSlug: cfg.tenantSlug,
    createdAt: Date.now(),
  };

  const res = NextResponse.redirect(authUrl.toString());
  res.cookies.set(OIDC_TX_COOKIE, sealCookiePayload(txPayload), cookieSecurityOptions(600));
  return res;
}
