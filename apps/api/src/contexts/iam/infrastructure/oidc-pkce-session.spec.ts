import { randomBytes } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import {
  MAX_COOKIE_CHUNK_BYTES,
  derivePkceChallenge,
  deriveSessionKey,
  findCookieChunkNames,
  generatePkceVerifier,
  joinCookieChunks,
  sanitizeReturnTo,
  sealEncryptedPayload,
  splitCookieChunks,
  unsealEncryptedPayload,
} from '@qhrm/shared';

describe('Next.js BFF OIDC PKCE & AES-256-GCM HttpOnly Session Security', () => {
  it('computes RFC 7636 S256 PKCE code_challenge accurately', () => {
    // Official RFC 7636 Appendix B test vector
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(derivePkceChallenge(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(generatePkceVerifier().length).toBeGreaterThanOrEqual(43);
  });

  it('seals and unseals OIDC session cookies with AES-256-GCM and rejects any tampering', () => {
    const key = deriveSessionKey('test-32-character-enterprise-session-secret-key');
    const payload = {
      accessToken: 'eyJhbGciOiJSUzI1NiJ9.payload.sig',
      refreshToken: 'rt_secret_123',
      expiresAt: 1_900_000_000_000,
      email: 'owner@qtsgroup.vn',
      displayName: 'Bùi Hoàng Quân',
      tenantSlug: 'qts-group',
    };

    const sealed = sealEncryptedPayload(payload, key);
    expect(sealed).not.toContain('owner@qtsgroup.vn');
    expect(sealed).not.toContain('rt_secret_123');

    const unsealed = unsealEncryptedPayload<typeof payload>(sealed, key);
    expect(unsealed).toEqual(payload);

    // Tampering with ciphertext must fail GCM authentication tag verification
    const parts = sealed.split('.');
    parts[parts.length - 1] = `${parts[parts.length - 1].slice(0, -2)}AA`;
    expect(unsealEncryptedPayload(parts.join('.'), key)).toBeNull();
  });

  it('splits large Keycloak OIDC token payloads across <= 3400-byte chunks and reassembles cleanly', () => {
    const key = deriveSessionKey('test-32-character-enterprise-session-secret-key');
    // Simulate an incompressible ~5.5KB Keycloak token set (high-entropy base64url JWTs/signatures)
    const bigSession = {
      accessToken: `eyJhbGciOiJSUzI1NiJ9.${randomBytes(1400).toString('base64url')}.${randomBytes(384).toString('base64url')}`,
      refreshToken: `eyJhbGciOiJIUzUxMiJ9.${randomBytes(1200).toString('base64url')}.${randomBytes(256).toString('base64url')}`,
      idToken: `eyJhbGciOiJSUzI1NiJ9.${randomBytes(1200).toString('base64url')}.${randomBytes(384).toString('base64url')}`,
      expiresAt: 1_900_000_000_000,
      email: 'thaomn@qtsgroup.vn',
      displayName: 'Mai Thảo',
      tenantSlug: 'qts',
    };

    const sealed = sealEncryptedPayload(bigSession, key);
    const chunks = splitCookieChunks('qhrm_session', sealed);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.value.length).toBeLessThanOrEqual(MAX_COOKIE_CHUNK_BYTES);
    }

    // Reassemble even if cookies arrive out of order
    const joined = joinCookieChunks('qhrm_session', [...chunks].reverse());
    expect(unsealEncryptedPayload<typeof bigSession>(joined, key)).toEqual(bigSession);

    // Reject missing chunk in sequence
    expect(joinCookieChunks('qhrm_session', chunks.slice(1))).toBeUndefined();

    // Cleanup helper finds all chunk names plus base name
    expect(findCookieChunkNames('qhrm_session', chunks)).toEqual(
      expect.arrayContaining(['qhrm_session', 'qhrm_session.0', 'qhrm_session.1']),
    );
  });

  it('blocks open redirects on returnTo parameter', () => {
    expect(sanitizeReturnTo('/payroll')).toBe('/payroll');
    expect(sanitizeReturnTo('https://evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('//evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('/\\evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('/api/auth/logout')).toBe('/');
  });
});
