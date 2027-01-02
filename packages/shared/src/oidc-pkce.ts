import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * RFC 6265 & Chromium cap individual cookies at 4096 bytes (name + value + attributes).
 * Keeping each chunk <= 3400 bytes guarantees browsers never silently drop large Keycloak
 * OIDC token sets (access_token + refresh_token + id_token).
 */
export const MAX_COOKIE_CHUNK_BYTES = 3400;

export function generatePkceVerifier(): string {
  return randomBytes(32).toString('base64url');
}

export function derivePkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function generateRandomState(): string {
  return randomBytes(24).toString('base64url');
}

export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (
    !raw ||
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    raw.startsWith('/api/') ||
    raw.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(raw)
  ) {
    return '/';
  }
  try {
    const parsed = new URL(raw, 'https://qhrm.local');
    if (parsed.origin !== 'https://qhrm.local') {
      return '/';
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

export function deriveSessionKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

export function sealEncryptedPayload<T>(payload: T, key32Bytes: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key32Bytes, iv);
  const raw = Buffer.from(JSON.stringify(payload), 'utf8');
  const compressed = deflateRawSync(raw);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `z.${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function unsealEncryptedPayload<T>(sealed: string | undefined, key32Bytes: Buffer): T | null {
  if (!sealed) return null;
  const parts = sealed.split('.');
  const isCompressed = parts.length === 4 && parts[0] === 'z';
  if (!isCompressed && parts.length !== 3) return null;
  try {
    const offset = isCompressed ? 1 : 0;
    const iv = Buffer.from(parts[offset], 'base64url');
    const authTag = Buffer.from(parts[offset + 1], 'base64url');
    const ciphertext = Buffer.from(parts[offset + 2], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key32Bytes, iv);
    decipher.setAuthTag(authTag);
    const plainBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const json = isCompressed ? inflateRawSync(plainBuf).toString('utf8') : plainBuf.toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export interface CookiePair {
  name: string;
  value: string;
}

export function splitCookieChunks(
  cookieName: string,
  value: string,
  maxChunkSize = MAX_COOKIE_CHUNK_BYTES,
): CookiePair[] {
  if (value.length <= maxChunkSize) {
    return [{ name: cookieName, value }];
  }
  const chunks: CookiePair[] = [];
  for (let i = 0, idx = 0; i < value.length; i += maxChunkSize, idx += 1) {
    chunks.push({
      name: `${cookieName}.${idx}`,
      value: value.slice(i, i + maxChunkSize),
    });
  }
  return chunks;
}

export function joinCookieChunks(
  cookieName: string,
  cookies: ReadonlyArray<CookiePair>,
): string | undefined {
  const direct = cookies.find((c) => c.name === cookieName)?.value;
  if (direct) return direct;

  const prefix = `${cookieName}.`;
  const indexed: Array<{ idx: number; value: string }> = [];
  for (const c of cookies) {
    if (!c.name.startsWith(prefix)) continue;
    const suffix = c.name.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    indexed.push({ idx: Number(suffix), value: c.value });
  }
  if (indexed.length === 0) return undefined;
  indexed.sort((a, b) => a.idx - b.idx);
  // Ensure contiguous 0..N-1 sequence so partial/corrupted chunk sets are rejected
  for (let i = 0; i < indexed.length; i += 1) {
    if (indexed[i].idx !== i) return undefined;
  }
  return indexed.map((c) => c.value).join('');
}

export function findCookieChunkNames(
  cookieName: string,
  cookies: ReadonlyArray<{ name: string }>,
): string[] {
  const prefix = `${cookieName}.`;
  const names = new Set<string>([cookieName]);
  for (const c of cookies) {
    if (c.name === cookieName || (c.name.startsWith(prefix) && /^\d+$/.test(c.name.slice(prefix.length)))) {
      names.add(c.name);
    }
  }
  return Array.from(names);
}
