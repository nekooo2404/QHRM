/**
 * Fail-Fast Production Environment Validator.
 * When `NODE_ENV === 'production'`, refuses to start if ANY critical secret,
 * OIDC JWKS parameter, or infrastructure credential is missing or left at a local dev default.
 */

const FORBIDDEN_PROD_VALUES = new Set([
  '',
  'qhrm_app_password',
  'qhrm_admin_password',
  'qhrm-vault-dev-token',
  'qhrm_s3_secret_change_me',
  'local-dev-per-tenant-hmac-secret',
  'qhrm-local-dev-internal-web-secret',
  'replace-me',
  'changeme',
]);

export interface EnvValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateRuntimeEnvironment(
  env: Record<string, string | undefined> = process.env,
): EnvValidationResult {
  const isProd = env.NODE_ENV === 'production';
  if (!isProd) {
    return { valid: true, errors: [] };
  }

  const errors: string[] = [];

  if ((env.SSO_MODE ?? 'local') !== 'live') {
    errors.push('NODE_ENV=production bắt buộc SSO_MODE=live (nghiêm cấm chế độ demo local).');
  }

  const requiredKeys = [
    'DATABASE_URL',
    'REDIS_URL',
    'VAULT_ADDR',
    'VAULT_TOKEN',
    'S3_ENDPOINT',
    'S3_ACCESS_KEY',
    'S3_SECRET_KEY',
    'SSO_BASE_URL',
    'SSO_OIDC_ISSUER',
    'SSO_OIDC_AUDIENCE',
    'SSO_JWKS_URL',
    'SSO_OAUTH_TOKEN_URL',
    'SSO_OAUTH_CLIENT_ID',
    'SSO_OAUTH_CLIENT_SECRET',
    'SSO_HMAC_SECRET',
    'SESSION_SECRET',
    'EMAIL_WEBHOOK_SECRET',
    'CORS_ORIGINS',
  ];

  for (const key of requiredKeys) {
    const val = (env[key] ?? '').trim();
    if (!val) {
      errors.push(`Thiếu biến môi trường production bắt buộc: ${key}`);
      continue;
    }
    if (FORBIDDEN_PROD_VALUES.has(val)) {
      errors.push(`Biến ${key} đang dùng giá trị mặc định dev/demo — bị cấm ở production.`);
    }
  }

  if (env.DATABASE_URL && env.DATABASE_URL.includes('qhrm_app_password')) {
    errors.push('DATABASE_URL đang chứa mật khẩu dev mặc định (qhrm_app_password).');
  }
  if (env.SSO_HMAC_SECRET && FORBIDDEN_PROD_VALUES.has(env.SSO_HMAC_SECRET.trim())) {
    errors.push('SSO_HMAC_SECRET đang dùng giá trị dev mặc định.');
  }
  if (env.CORS_ORIGINS && env.CORS_ORIGINS.includes('*')) {
    errors.push('CORS_ORIGINS không được phép chứa wildcard "*" ở production.');
  }

  return { valid: errors.length === 0, errors };
}

export function assertProductionEnvironment(
  env: Record<string, string | undefined> = process.env,
): void {
  const result = validateRuntimeEnvironment(env);
  if (!result.valid) {
    throw new Error(
      `FATAL PRODUCTION CONFIGURATION ERROR:\n- ${result.errors.join('\n- ')}`,
    );
  }
}

export function requireEnvInProduction(
  key: string,
  devDefault: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const val = env[key]?.trim();
  if (val) return val;
  if (env.NODE_ENV === 'production') {
    throw new Error(`Missing required production environment variable: ${key}`);
  }
  return devDefault;
}
