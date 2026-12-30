import { createHmac, timingSafeEqual } from 'node:crypto';

export function computeHrmSignature(rawBody: string | Buffer, tenantSecret: string): string {
  return createHmac('sha256', tenantSecret).update(rawBody).digest('hex');
}

export function verifyHrmSignature(
  rawBody: string | Buffer,
  providedSignature: string,
  tenantSecret: string,
): boolean {
  if (!providedSignature || !tenantSecret) {
    return false;
  }
  const normalized = providedSignature.startsWith('sha256=')
    ? providedSignature.slice(7)
    : providedSignature;
  const expected = computeHrmSignature(rawBody, tenantSecret);

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(normalized, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}
