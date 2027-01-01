import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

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
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/api/')) {
    return '/';
  }
  return raw;
}

export function deriveSessionKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

export function sealEncryptedPayload<T>(payload: T, key32Bytes: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key32Bytes, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function unsealEncryptedPayload<T>(sealed: string | undefined, key32Bytes: Buffer): T | null {
  if (!sealed) return null;
  const parts = sealed.split('.');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const authTag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key32Bytes, iv);
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plain) as T;
  } catch {
    return null;
  }
}
