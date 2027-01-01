import { NextRequest, NextResponse } from 'next/server';
import {
  OIDC_TX_COOKIE,
  cookieSecurityOptions,
  derivePkceChallenge,
  generatePkceVerifier,
  generateRandomState,
  getOidcConfig,
  sanitizeReturnTo,
  sealCookiePayload,
  type OidcTxPayload,
} from '@/lib/oidc-server';

export async function GET(req: NextRequest) {
  const cfg = getOidcConfig(req);
  const returnTo = sanitizeReturnTo(req.nextUrl.searchParams.get('returnTo'));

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
    createdAt: Date.now(),
  };

  const res = NextResponse.redirect(authUrl.toString());
  res.cookies.set(OIDC_TX_COOKIE, sealCookiePayload(txPayload), cookieSecurityOptions(600));
  return res;
}
