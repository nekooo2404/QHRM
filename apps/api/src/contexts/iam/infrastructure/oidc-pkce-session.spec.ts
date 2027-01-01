import { describe, it, expect } from 'vitest';
import {
  derivePkceChallenge,
  deriveSessionKey,
  generatePkceVerifier,
  sanitizeReturnTo,
  sealEncryptedPayload,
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
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
    expect(unsealEncryptedPayload(tampered, key)).toBeNull();
  });

  it('blocks open redirects on returnTo parameter', () => {
    expect(sanitizeReturnTo('/payroll')).toBe('/payroll');
    expect(sanitizeReturnTo('https://evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('//evil.example.com')).toBe('/');
    expect(sanitizeReturnTo('/api/auth/logout')).toBe('/');
  });
});
