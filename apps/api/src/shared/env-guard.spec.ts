import { describe, it, expect } from 'vitest';
import { validateRuntimeEnvironment } from './env-guard';

describe('Production Fail-Fast Environment Guard', () => {
  it('allows standalone local defaults when NODE_ENV is not production', () => {
    const res = validateRuntimeEnvironment({ NODE_ENV: 'development', SSO_MODE: 'local' });
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('rejects SSO_MODE=local, missing secrets, or dev default passwords in production', () => {
    const res = validateRuntimeEnvironment({
      NODE_ENV: 'production',
      SSO_MODE: 'local',
      DATABASE_URL: 'postgres://qhrm_app:qhrm_app_password@db:5432/qhrm',
      VAULT_ADDR: 'https://vault.internal',
      VAULT_TOKEN: 'qhrm-vault-dev-token',
      S3_SECRET_KEY: 'qhrm_s3_secret_change_me',
      CORS_ORIGINS: '*',
    });

    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('SSO_MODE=live'))).toBe(true);
    expect(res.errors.some((e) => e.includes('qhrm_app_password'))).toBe(true);
    expect(res.errors.some((e) => e.includes('VAULT_TOKEN'))).toBe(true);
    expect(res.errors.some((e) => e.includes('S3_SECRET_KEY'))).toBe(true);
    expect(res.errors.some((e) => e.includes('CORS_ORIGINS'))).toBe(true);
    expect(res.errors.some((e) => e.includes('EMAIL_WEBHOOK_SECRET'))).toBe(true);
  });

  it('passes when all production secrets and live SSO settings are properly configured', () => {
    const res = validateRuntimeEnvironment({
      NODE_ENV: 'production',
      SSO_MODE: 'live',
      DATABASE_URL: 'postgres://qhrm_app:Str0ng_Prod_P@ss!@pg.internal:5432/qhrm',
      REDIS_URL: 'redis://:Str0ng_Redis_P@ss!@redis.internal:6379',
      VAULT_ADDR: 'https://vault.internal:8200',
      VAULT_TOKEN: 'hvs.real_approle_token_xyz',
      S3_ENDPOINT: 'https://s3.internal',
      S3_ACCESS_KEY: 'prod_s3_key',
      S3_SECRET_KEY: 'prod_s3_super_secret',
      SSO_BASE_URL: 'https://sso.qtsgroup.vn',
      SSO_OIDC_ISSUER: 'https://sso.qtsgroup.vn/realms/platform',
      SSO_OIDC_AUDIENCE: 'qhrm-web',
      SSO_JWKS_URL: 'https://sso.qtsgroup.vn/realms/platform/protocol/openid-connect/certs',
      SSO_OAUTH_TOKEN_URL: 'https://sso.qtsgroup.vn/realms/platform/protocol/openid-connect/token',
      SSO_OAUTH_CLIENT_ID: 'qhrm-sync-client',
      SSO_OAUTH_CLIENT_SECRET: 'real_oauth_secret',
      SSO_HMAC_SECRET: 'prod_hmac_signing_secret_256bit',
      SESSION_SECRET: 'prod_session_encryption_secret_256bit',
      EMAIL_WEBHOOK_SECRET: 'whsec_real_signing_secret',
      CORS_ORIGINS: 'https://hrm.qtsgroup.vn',
    });

    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });
});
