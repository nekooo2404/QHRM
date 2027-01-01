import { NextRequest, NextResponse } from 'next/server';
import {
  OIDC_TX_COOKIE,
  SESSION_COOKIE,
  getAuthMode,
  getOidcConfig,
  unsealCookiePayload,
  type OidcSessionPayload,
} from '@/lib/oidc-server';

export async function POST(req: NextRequest) {
  const authMode = getAuthMode();
  const session = unsealCookiePayload<OidcSessionPayload>(req.cookies.get(SESSION_COOKIE)?.value);

  let endSessionUrl: string | null = null;
  if (authMode === 'oidc') {
    const cfg = getOidcConfig(req);
    const url = new URL(cfg.endSessionEndpoint);
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('post_logout_redirect_uri', cfg.postLogoutRedirectUri);
    if (session?.idToken) {
      url.searchParams.set('id_token_hint', session.idToken);
    }
    endSessionUrl = url.toString();
  }

  const res = NextResponse.json({ ok: true, endSessionUrl });
  res.cookies.delete(SESSION_COOKIE);
  res.cookies.delete(OIDC_TX_COOKIE);
  return res;
}
