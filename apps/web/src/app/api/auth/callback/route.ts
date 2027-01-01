import { NextRequest, NextResponse } from 'next/server';
import {
  OIDC_TX_COOKIE,
  SESSION_COOKIE,
  cookieSecurityOptions,
  exchangeAuthorizationCode,
  getOidcConfig,
  getPublicAppOrigin,
  sanitizeReturnTo,
  sealCookiePayload,
  unsealCookiePayload,
  type OidcTxPayload,
} from '@/lib/oidc-server';

export async function GET(req: NextRequest) {
  const errorParam = req.nextUrl.searchParams.get('error');
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');

  const publicOrigin = getPublicAppOrigin(req);
  const loginUrl = new URL('/login', publicOrigin);

  if (errorParam) {
    loginUrl.searchParams.set('error', errorParam);
    return NextResponse.redirect(loginUrl);
  }

  const tx = unsealCookiePayload<OidcTxPayload>(req.cookies.get(OIDC_TX_COOKIE)?.value);
  if (!tx || !code || !state || tx.state !== state || Date.now() - tx.createdAt > 10 * 60_000) {
    loginUrl.searchParams.set('error', 'invalid_oidc_state');
    return NextResponse.redirect(loginUrl);
  }

  try {
    const cfg = getOidcConfig(req);
    const session = await exchangeAuthorizationCode({
      code,
      codeVerifier: tx.codeVerifier,
      redirectUri: cfg.redirectUri,
    });

    const destination = new URL(sanitizeReturnTo(tx.returnTo), publicOrigin);
    const res = NextResponse.redirect(destination);
    res.cookies.delete(OIDC_TX_COOKIE);
    res.cookies.set(SESSION_COOKIE, sealCookiePayload(session), cookieSecurityOptions(8 * 3600));
    return res;
  } catch (err) {
    loginUrl.searchParams.set(
      'error',
      err instanceof Error ? err.message.slice(0, 140) : 'token_exchange_failed',
    );
    const res = NextResponse.redirect(loginUrl);
    res.cookies.delete(OIDC_TX_COOKIE);
    return res;
  }
}
