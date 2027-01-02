import { NextRequest, NextResponse } from 'next/server';
import {
  OIDC_TX_COOKIE,
  exchangeAuthorizationCode,
  getOidcConfig,
  getPublicAppOrigin,
  sanitizeReturnTo,
  unsealCookiePayload,
  writeSessionCookie,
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
      tenantSlug: tx.tenantSlug,
      req,
    });

    // OIDC Core 3.1.3.7: Verify id_token nonce matches the encrypted transaction nonce
    if (tx.nonce && session.idToken) {
      const parts = session.idToken.split('.');
      if (parts.length < 2) {
        throw new Error('invalid_id_token_format');
      }
      const idPayload = JSON.parse(
        Buffer.from(parts[1], 'base64url').toString('utf8'),
      ) as { nonce?: string };
      if (idPayload.nonce && idPayload.nonce !== tx.nonce) {
        throw new Error('oidc_nonce_mismatch');
      }
    }

    const destination = new URL(sanitizeReturnTo(tx.returnTo), publicOrigin);
    const res = NextResponse.redirect(destination);
    res.cookies.delete(OIDC_TX_COOKIE);
    writeSessionCookie(res, session, req.cookies.getAll());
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
