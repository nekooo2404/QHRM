import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  cookieSecurityOptions,
  getAuthMode,
  getInternalApiBase,
  refreshOidcSession,
  sealCookiePayload,
  unsealCookiePayload,
  type OidcSessionPayload,
} from '@/lib/oidc-server';

/**
 * Next.js BFF API Proxy (`/api/proxy/*` -> `${INTERNAL_API_URL}/api/*`):
 * - In `oidc` / production mode: decrypts the HttpOnly `qhrm_session` cookie,
 *   auto-refreshes expiring tokens via Keycloak, and attaches `Authorization: Bearer <jwt>`.
 *   Never allows browser JS to see raw access/refresh tokens or spoof `x-actor-email`.
 * - In non-production `local` mode: forwards `x-actor-email` for local dev convenience.
 */
async function proxyHandler(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const authMode = getAuthMode();
  const targetUrl = `${getInternalApiBase()}/api/${path.join('/')}${req.nextUrl.search}`;

  const outboundHeaders = new Headers();
  const contentType = req.headers.get('content-type');
  if (contentType) outboundHeaders.set('content-type', contentType);
  const legalEntityId = req.headers.get('x-legal-entity-id');
  if (legalEntityId) outboundHeaders.set('x-legal-entity-id', legalEntityId);
  const forwardedFor = req.headers.get('x-forwarded-for');
  if (forwardedFor) outboundHeaders.set('x-forwarded-for', forwardedFor);
  const ua = req.headers.get('user-agent');
  if (ua) outboundHeaders.set('user-agent', ua);

  let refreshedSession: OidcSessionPayload | null = null;

  if (authMode === 'oidc') {
    let session = unsealCookiePayload<OidcSessionPayload>(req.cookies.get(SESSION_COOKIE)?.value);
    if (!session) {
      return NextResponse.json(
        { code: 'UNAUTHORIZED', message: 'Phiên đăng nhập SSO chưa tồn tại hoặc đã hết hạn.' },
        { status: 401 },
      );
    }
    if (session.expiresAt <= Date.now() + 60_000) {
      const next = await refreshOidcSession(session);
      if (!next) {
        const res = NextResponse.json(
          { code: 'UNAUTHORIZED', message: 'Phiên đăng nhập SSO đã hết hạn, vui lòng đăng nhập lại.' },
          { status: 401 },
        );
        res.cookies.delete(SESSION_COOKIE);
        return res;
      }
      session = next;
      refreshedSession = next;
    }
    outboundHeaders.set('authorization', `Bearer ${session.accessToken}`);
  } else {
    const actorEmail = req.headers.get('x-actor-email');
    if (actorEmail) outboundHeaders.set('x-actor-email', actorEmail);
  }

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const bodyBuffer = hasBody ? await req.arrayBuffer() : undefined;

  const upstream = await fetch(targetUrl, {
    method: req.method,
    headers: outboundHeaders,
    body: bodyBuffer,
    cache: 'no-store',
  });

  const respHeaders = new Headers();
  for (const h of [
    'content-type',
    'content-disposition',
    'cache-control',
    'x-document-total-pages',
    'x-document-renderer',
  ]) {
    const val = upstream.headers.get(h);
    if (val) respHeaders.set(h, val);
  }

  const upstreamBytes = await upstream.arrayBuffer();
  const res = new NextResponse(upstreamBytes, {
    status: upstream.status,
    headers: respHeaders,
  });

  if (refreshedSession) {
    res.cookies.set(
      SESSION_COOKIE,
      sealCookiePayload(refreshedSession),
      cookieSecurityOptions(8 * 3600),
    );
  }
  return res;
}

export const GET = proxyHandler;
export const POST = proxyHandler;
export const PUT = proxyHandler;
export const PATCH = proxyHandler;
export const DELETE = proxyHandler;
