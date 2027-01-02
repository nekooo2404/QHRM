import { NextRequest, NextResponse } from 'next/server';
import {
  LAST_TENANT_COOKIE,
  OIDC_TX_COOKIE,
  clearSessionCookie,
  getAuthMode,
  getOidcConfig,
  readSessionCookie,
  resolveOidcConfigForTenant,
} from '@/lib/oidc-server';

export async function POST(req: NextRequest) {
  const authMode = getAuthMode();
  const session = readSessionCookie(req);

  let endSessionUrl: string | null = null;
  if (authMode === 'oidc') {
    const cfg = (await resolveOidcConfigForTenant(session?.tenantSlug, req)) ?? getOidcConfig(req);
    const url = new URL(cfg.endSessionEndpoint);
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('post_logout_redirect_uri', cfg.postLogoutRedirectUri);
    if (session?.idToken) {
      url.searchParams.set('id_token_hint', session.idToken);
    }
    endSessionUrl = url.toString();
  }

  const res = NextResponse.json({ ok: true, endSessionUrl });
  clearSessionCookie(res, req.cookies.getAll());
  res.cookies.delete(OIDC_TX_COOKIE);
  res.cookies.delete(LAST_TENANT_COOKIE);
  return res;
}
