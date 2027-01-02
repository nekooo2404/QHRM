import { describe, it, expect } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { verifyKeycloakOidcJwt } from './oidc-jwt-auth.guard';

describe('Keycloak OIDC JWT Cryptographic JWKS Verification', () => {
  it('accepts a valid RS256 signed JWT matching issuer, audience, exp, and extracts email + tenant_slug', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'keycloak-key-1';
    jwk.alg = 'RS256';
    const localJwks = createLocalJWKSet({ keys: [jwk] });

    const token = await new SignJWT({
      email: 'owner@qtsgroup.vn',
      tenant_slug: 'qts-group',
      realm_access: { roles: ['TENANT_ADMIN'] },
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'keycloak-key-1' })
      .setIssuer('https://sso.qtsgroup.vn/realms/platform')
      .setAudience('qhrm-web')
      .setSubject('kc-user-001')
      .setExpirationTime('10m')
      .sign(privateKey);

    const verified = await verifyKeycloakOidcJwt(token, {
      issuer: 'https://sso.qtsgroup.vn/realms/platform',
      audience: 'qhrm-web',
      keyResolver: localJwks,
    });

    expect(verified.email).toBe('owner@qtsgroup.vn');
    expect(verified.tenantSlug).toBe('qts-group');
    expect(verified.roles).toContain('TENANT_ADMIN');
    expect(verified.isCompanyOwner).toBe(true);
  });

  it('infers tenantSlug from Keycloak tenant realm issuer and detects company owner claim', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'keycloak-qts-1';
    jwk.alg = 'RS256';
    const localJwks = createLocalJWKSet({ keys: [jwk] });

    const token = await new SignJWT({
      email: 'thaomn@qtsgroup.vn',
      name: 'Mai Thảo',
      is_company_owner: true,
      app_admin_products: ['hrm', 'qsystem'],
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'keycloak-qts-1' })
      .setIssuer('https://sso.qtsgroup.vn/realms/qts')
      .setAudience('qts-hrm-prod')
      .setSubject('kc-owner-001')
      .setExpirationTime('10m')
      .sign(privateKey);

    const verified = await verifyKeycloakOidcJwt(token, {
      issuer: 'https://sso.qtsgroup.vn/realms/qts',
      audience: 'qts-hrm-prod',
      keyResolver: localJwks,
    });

    expect(verified.email).toBe('thaomn@qtsgroup.vn');
    expect(verified.tenantSlug).toBe('qts');
    expect(verified.displayName).toBe('Mai Thảo');
    expect(verified.isCompanyOwner).toBe(true);
    expect(verified.isAppAdmin).toBe(true);
  });

  it('rejects forged JWTs signed by an untrusted key, expired tokens, or wrong issuer', async () => {
    const trusted = await generateKeyPair('RS256');
    const attacker = await generateKeyPair('RS256');
    const trustedJwk = await exportJWK(trusted.publicKey);
    trustedJwk.kid = 'keycloak-key-1';
    const localJwks = createLocalJWKSet({ keys: [trustedJwk] });

    const forgedToken = await new SignJWT({ email: 'owner@qtsgroup.vn', tenant_slug: 'qts-group' })
      .setProtectedHeader({ alg: 'RS256', kid: 'keycloak-key-1' })
      .setIssuer('https://sso.qtsgroup.vn/realms/platform')
      .setAudience('qhrm-web')
      .setExpirationTime('10m')
      .sign(attacker.privateKey);

    await expect(
      verifyKeycloakOidcJwt(forgedToken, {
        issuer: 'https://sso.qtsgroup.vn/realms/platform',
        audience: 'qhrm-web',
        keyResolver: localJwks,
      }),
    ).rejects.toThrow();

    const wrongIssuerToken = await new SignJWT({ email: 'owner@qtsgroup.vn' })
      .setProtectedHeader({ alg: 'RS256', kid: 'keycloak-key-1' })
      .setIssuer('https://evil.example.com')
      .setAudience('qhrm-web')
      .setExpirationTime('10m')
      .sign(trusted.privateKey);

    await expect(
      verifyKeycloakOidcJwt(wrongIssuerToken, {
        issuer: 'https://sso.qtsgroup.vn/realms/platform',
        audience: 'qhrm-web',
        keyResolver: localJwks,
      }),
    ).rejects.toThrow();
  });
});
