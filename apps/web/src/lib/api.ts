import type { GuidedAccessRequestError } from '@qhrm/shared';

export interface ApiContextHeaders {
  authMode?: 'oidc' | 'local';
  actorEmail?: string;
  enterpriseId?: string;
  legalEntityId?: string | 'ALL';
}

export class GuidedAccessException extends Error {
  constructor(public readonly guided: GuidedAccessRequestError) {
    super(guided.message);
    this.name = 'GuidedAccessException';
  }
}

export class UnauthorizedSessionException extends Error {
  constructor(message = 'Phiên đăng nhập SSO đã hết hạn. Vui lòng đăng nhập lại.') {
    super(message);
    this.name = 'UnauthorizedSessionException';
  }
}

/**
 * Rewrites `/api/v1/...` -> `/api/proxy/v1/...` so every browser call flows through
 * the Next.js BFF Proxy, which attaches the HttpOnly AES-256-GCM encrypted OIDC Bearer JWT
 * server-side without ever exposing tokens to client JavaScript.
 */
function resolveProxyUrl(path: string): string {
  if (path.startsWith('/api/v1/')) {
    return `/api/proxy/${path.slice('/api/'.length)}`;
  }
  return path;
}

export function buildApiHeaders(
  ctx: ApiContextHeaders,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    ...(ctx.authMode === 'local' && ctx.actorEmail ? { 'x-actor-email': ctx.actorEmail } : {}),
    ...(ctx.enterpriseId ? { 'x-enterprise-id': ctx.enterpriseId } : {}),
    ...(ctx.legalEntityId ? { 'x-legal-entity-id': ctx.legalEntityId } : {}),
    ...extra,
  };
}

async function parseApiError(res: Response): Promise<never> {
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) {
    throw new UnauthorizedSessionException(body?.message);
  }
  if (
    res.status === 403 &&
    body &&
    (body.code === 'ENTITLEMENT_REQUIRED' ||
      body.code === 'SUBSCRIPTION_READ_ONLY' ||
      body.code === 'FORBIDDEN_SCOPE')
  ) {
    throw new GuidedAccessException(body as GuidedAccessRequestError);
  }
  const issuesMsg =
    Array.isArray(body?.issues) && body.issues.length > 0
      ? ` (${body.issues.map((i: { path?: string; message?: string }) => `${i.path}: ${i.message}`).join('; ')})`
      : '';
  throw new Error(`${body?.message ?? `HTTP ${res.status}`}${issuesMsg}`);
}

export async function apiRequest<T>(
  path: string,
  ctx: ApiContextHeaders,
  options: RequestInit = {},
): Promise<T> {
  const headers = buildApiHeaders(ctx, {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  });

  const res = await fetch(resolveProxyUrl(path), {
    ...options,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });

  if (!res.ok) {
    await parseApiError(res);
  }

  return (await res.json()) as T;
}

export async function apiDownloadBlob(
  path: string,
  ctx: ApiContextHeaders,
  fallbackFileName: string,
): Promise<void> {
  const res = await fetch(resolveProxyUrl(path), {
    headers: buildApiHeaders(ctx),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!res.ok) {
    await parseApiError(res);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^"]+)"?/i.exec(disposition);
  const fileName = match ? decodeURIComponent(match[1]) : fallbackFileName;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export async function apiFetchProtectedImage(
  path: string,
  ctx: ApiContextHeaders,
): Promise<{ objectUrl: string; totalPages: number; renderer: string }> {
  const res = await fetch(resolveProxyUrl(path), {
    headers: buildApiHeaders(ctx),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!res.ok) {
    await parseApiError(res);
  }
  const blob = await res.blob();
  const totalPages = Number(res.headers.get('X-Document-Total-Pages') ?? '1') || 1;
  const renderer = res.headers.get('X-Document-Renderer') ?? 'node-rasterizer';
  return {
    objectUrl: URL.createObjectURL(blob),
    totalPages,
    renderer,
  };
}
