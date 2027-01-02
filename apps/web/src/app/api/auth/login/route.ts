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
 * - Only starts OIDC PKCE directly against a Keycloak Realm when `?tenant=<slug>` is explicitly
 *   supplied (i.e. 1-click launch from QTS SSO Workspace Hub or returning handshake from
 *   QTS SSO Unified Login `?continue_app=hrm`, where the user already has an active SSO session).
 * - Otherwise ALWAYS routes through the single unified 3-row QTS SSO login page
 *   (`https://sso.qtsgroup.vn/?continue_app=hrm`) so users NEVER see a second Keycloak `login.ftl`
 *   screen even if their previous SSO session expired.
 */
export async function GET(req: NextRequest) {
  const returnTo = sanitizeReturnTo(req.nextUrl.searchParams.get('returnTo'));
  const forceSwitch = req.nextUrl.searchParams.get('switch') === '1';
  const queryTenant = forceSwitch ? null : sanitizeTenantSlug(req.nextUrl.searchParams.get('tenant'));

  const cfg = queryTenant ? await resolveOidcConfigForTenant(queryTenant, req) : null;

  if (!cfg) {
    const ssoPortal = new URL('/', getSsoPortalUrl());
    ssoPortal.searchParams.set('continue_app', 'hrm');
    if (returnTo && returnTo !== '/') {
      ssoPortal.searchParams.set('return_to', returnTo);
    }
    const res = NextResponse.redirect(ssoPortal.toString());
    if (forceSwitch) {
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
