import type { GuidedAccessRequestError } from '@qhrm/shared';

export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100';

export interface ApiContextHeaders {
  actorEmail: string;
  enterpriseId?: string;
  legalEntityId?: string | 'ALL';
}

export class GuidedAccessException extends Error {
  constructor(public readonly guided: GuidedAccessRequestError) {
    super(guided.message);
    this.name = 'GuidedAccessException';
  }
}

export async function apiRequest<T>(
  path: string,
  ctx: ApiContextHeaders,
  options: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-actor-email': ctx.actorEmail,
    ...(ctx.enterpriseId ? { 'x-enterprise-id': ctx.enterpriseId } : {}),
    ...(ctx.legalEntityId ? { 'x-legal-entity-id': ctx.legalEntityId } : {}),
    ...((options.headers as Record<string, string>) ?? {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    cache: 'no-store',
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (
      res.status === 403 &&
      body &&
      (body.code === 'ENTITLEMENT_REQUIRED' ||
        body.code === 'SUBSCRIPTION_READ_ONLY' ||
        body.code === 'FORBIDDEN_SCOPE')
    ) {
      throw new GuidedAccessException(body as GuidedAccessRequestError);
    }
    throw new Error(body?.message ?? `HTTP ${res.status}`);
  }

  return (await res.json()) as T;
}
