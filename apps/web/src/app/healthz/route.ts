import { NextResponse } from 'next/server';
import { getInternalApiBase } from '@/lib/oidc-server';

/**
 * Public Health Check endpoint (`GET /healthz`) required by Enterprise SSO Control Plane
 * (`hrm.qtsgroup.vn:443/healthz`), Nginx upstream checks, and container orchestrators.
 */
export async function GET() {
  const apiBase = getInternalApiBase();
  try {
    const res = await fetch(`${apiBase}/api/v1/iam/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4_000),
    });
    const apiHealth = res.ok ? await res.json() : null;
    const healthy = res.ok && apiHealth?.status === 'ok';
    return NextResponse.json(
      {
        status: healthy ? 'ok' : 'degraded',
        service: 'qhrm',
        domain: 'hrm.qtsgroup.vn',
        web: 'ok',
        api: apiHealth ?? { status: 'unreachable' },
        timestamp: new Date().toISOString(),
      },
      { status: healthy ? 200 : 503 },
    );
  } catch {
    return NextResponse.json(
      {
        status: 'degraded',
        service: 'qhrm',
        domain: 'hrm.qtsgroup.vn',
        web: 'ok',
        api: { status: 'unreachable' },
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    );
  }
}
