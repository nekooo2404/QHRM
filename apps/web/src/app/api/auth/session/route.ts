import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  cookieSecurityOptions,
  getAuthMode,
  refreshOidcSession,
  sealCookiePayload,
  unsealCookiePayload,
  type OidcSessionPayload,
} from '@/lib/oidc-server';

export async function GET(req: NextRequest) {
  const authMode = getAuthMode();

  if (authMode === 'local') {
    return NextResponse.json({
      authMode: 'local',
      authenticated: true,
      user: null,
    });
  }

  let session = unsealCookiePayload<OidcSessionPayload>(req.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    return NextResponse.json({ authMode: 'oidc', authenticated: false, user: null });
  }

  let refreshed = false;
  if (session.expiresAt <= Date.now() + 60_000) {
    const next = await refreshOidcSession(session);
    if (!next) {
      const expiredRes = NextResponse.json({ authMode: 'oidc', authenticated: false, user: null });
      expiredRes.cookies.delete(SESSION_COOKIE);
      return expiredRes;
    }
    session = next;
    refreshed = true;
  }

  // Never expose raw accessToken / refreshToken to client JavaScript!
  const res = NextResponse.json({
    authMode: 'oidc',
    authenticated: true,
    user: {
      email: session.email,
      displayName: session.displayName,
      tenantSlug: session.tenantSlug ?? null,
      expiresAt: new Date(session.expiresAt).toISOString(),
    },
  });

  if (refreshed) {
    res.cookies.set(SESSION_COOKIE, sealCookiePayload(session), cookieSecurityOptions(8 * 3600));
  }
  return res;
}
