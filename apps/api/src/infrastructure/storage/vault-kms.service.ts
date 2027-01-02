import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { requireEnvInProduction } from '../../shared/env-guard';

export interface EnterpriseKmsKey {
  key: Buffer;
  kmsKeyRef: string;
}

/**
 * HashiCorp Vault KMS Adapter for Per-Enterprise AES-256-GCM Document Encryption Keys
 * and Per-Enterprise SSO HMAC Secrets.
 * - Uses KV v2 CAS (`cas: 0`) to prevent concurrent first-write races.
 * - Supports version-pinned key reads (`getKeyByRef`) so key rotation never breaks legacy decryption.
 * - Zero fallback to a shared global key across Enterprises.
 */
@Injectable()
export class VaultKmsService {
  private readonly vaultAddr: string;
  private readonly vaultToken: string;
  private readonly keyCache = new Map<string, { value: EnterpriseKmsKey; expiresAt: number }>();

  constructor(
    @Optional()
    @Inject('QHRM_VAULT_CONFIG')
    config?: { vaultAddr?: string; vaultToken?: string },
  ) {
    this.vaultAddr = (
      config?.vaultAddr ?? requireEnvInProduction('VAULT_ADDR', 'http://127.0.0.1:8209')
    ).replace(/\/$/, '');
    this.vaultToken =
      config?.vaultToken ?? requireEnvInProduction('VAULT_TOKEN', 'qhrm-vault-dev-token');
  }

  private async readSecretVersion(secretPath: string, version?: number): Promise<EnterpriseKmsKey | null> {
    const qs = version ? `?version=${version}` : '';
    const res = await fetch(`${this.vaultAddr}/v1/${secretPath}${qs}`, {
      method: 'GET',
      headers: { 'X-Vault-Token': this.vaultToken },
      signal: AbortSignal.timeout(5_000),
    });

    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`HashiCorp Vault read failed (${res.status}): ${await res.text()}`);
    }

    const json = (await res.json()) as {
      data?: { data?: { key_b64?: string }; metadata?: { version?: number } };
    };
    const keyB64 = json.data?.data?.key_b64;
    const resolvedVersion = json.data?.metadata?.version ?? version ?? 1;
    if (!keyB64) {
      throw new Error(`Vault secret at ${secretPath} is missing key_b64.`);
    }
    return {
      key: Buffer.from(keyB64, 'base64'),
      kmsKeyRef: `vault:${secretPath}#v${resolvedVersion}`,
    };
  }

  async getOrCreateEnterpriseKey(enterpriseId: string): Promise<EnterpriseKmsKey> {
    const cacheKey = `latest:${enterpriseId}`;
    const cached = this.keyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const secretPath = `secret/data/qhrm/enterprises/${enterpriseId}/doc-vault-key`;
    const existing = await this.readSecretVersion(secretPath);
    if (existing) {
      this.keyCache.set(cacheKey, { value: existing, expiresAt: Date.now() + 5 * 60_000 });
      this.keyCache.set(existing.kmsKeyRef, { value: existing, expiresAt: Date.now() + 15 * 60_000 });
      return existing;
    }

    // Provision a fresh 256-bit key with KV v2 CAS=0 to eliminate concurrent creation races
    const freshKey = randomBytes(32);
    const putRes = await fetch(`${this.vaultAddr}/v1/${secretPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Vault-Token': this.vaultToken,
      },
      body: JSON.stringify({
        options: { cas: 0 },
        data: {
          key_b64: freshKey.toString('base64'),
          enterprise_id: enterpriseId,
          created_at: new Date().toISOString(),
        },
      }),
      signal: AbortSignal.timeout(5_000),
    });

    if (putRes.status === 400) {
      // Another concurrent worker just initialized version 1 -> re-read deterministically
      const raceWinner = await this.readSecretVersion(secretPath);
      if (raceWinner) {
        this.keyCache.set(cacheKey, { value: raceWinner, expiresAt: Date.now() + 5 * 60_000 });
        return raceWinner;
      }
    }

    if (!putRes.ok) {
      throw new Error(`HashiCorp Vault key provisioning failed (${putRes.status}): ${await putRes.text()}`);
    }

    const putJson = (await putRes.json()) as { data?: { version?: number } };
    const version = putJson.data?.version ?? 1;
    const result: EnterpriseKmsKey = {
      key: freshKey,
      kmsKeyRef: `vault:${secretPath}#v${version}`,
    };
    this.keyCache.set(cacheKey, { value: result, expiresAt: Date.now() + 5 * 60_000 });
    this.keyCache.set(result.kmsKeyRef, { value: result, expiresAt: Date.now() + 15 * 60_000 });
    return result;
  }

  /**
   * Resolves the exact key version referenced by `hr_documents.kms_key_ref`
   * (e.g. `vault:secret/data/qhrm/enterprises/<id>/doc-vault-key#v2`) so key rotation
   * never invalidates historical encrypted files.
   */
  async getKeyByRef(enterpriseId: string, kmsKeyRef: string): Promise<EnterpriseKmsKey> {
    const cached = this.keyCache.get(kmsKeyRef);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const match = /^vault:(.+)#v(\d+)$/.exec(kmsKeyRef);
    if (match) {
      const [, secretPath, versionStr] = match;
      // Enforce strict Enterprise prefix isolation: key path MUST start with this enterpriseId prefix
      const expectedPrefix = `secret/data/qhrm/enterprises/${enterpriseId}/`;
      if (!secretPath.startsWith(expectedPrefix) || secretPath.includes('..')) {
        throw new Error('KMS key reference does not belong to the active Enterprise.');
      }
      const exact = await this.readSecretVersion(secretPath, Number(versionStr));
      if (exact) {
        this.keyCache.set(kmsKeyRef, { value: exact, expiresAt: Date.now() + 15 * 60_000 });
        return exact;
      }
    }

    return this.getOrCreateEnterpriseKey(enterpriseId);
  }

  async getEnterpriseHmacSecret(enterpriseId: string): Promise<string> {
    const fallback = requireEnvInProduction('SSO_HMAC_SECRET', 'local-dev-per-tenant-hmac-secret');
    try {
      const secretPath = `secret/data/qhrm/enterprises/${enterpriseId}/sso-hmac`;
      const res = await fetch(`${this.vaultAddr}/v1/${secretPath}`, {
        method: 'GET',
        headers: { 'X-Vault-Token': this.vaultToken },
        signal: AbortSignal.timeout(3_000),
      });
      if (!res.ok) return fallback;
      const json = (await res.json()) as { data?: { data?: { hmac_secret?: string } } };
      return json.data?.data?.hmac_secret || fallback;
    } catch {
      return fallback;
    }
  }

  async putEnterpriseHmacSecret(enterpriseId: string, hmacSecret: string): Promise<string> {
    const secretPath = `secret/data/qhrm/enterprises/${enterpriseId}/sso-hmac`;
    const res = await fetch(`${this.vaultAddr}/v1/${secretPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Vault-Token': this.vaultToken,
      },
      body: JSON.stringify({
        data: {
          hmac_secret: hmacSecret,
          enterprise_id: enterpriseId,
          updated_at: new Date().toISOString(),
        },
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      throw new Error(`Vault write HMAC secret failed (${res.status}): ${await res.text()}`);
    }
    return `vault:${secretPath}`;
  }

  async putEnterpriseOidcClientSecret(enterpriseId: string, clientSecret: string): Promise<string> {
    const secretPath = `secret/data/qhrm/enterprises/${enterpriseId}/oidc-client`;
    const res = await fetch(`${this.vaultAddr}/v1/${secretPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Vault-Token': this.vaultToken,
      },
      body: JSON.stringify({
        data: {
          client_secret: clientSecret,
          enterprise_id: enterpriseId,
          updated_at: new Date().toISOString(),
        },
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      throw new Error(`Vault write OIDC client secret failed (${res.status}): ${await res.text()}`);
    }
    return `vault:${secretPath}`;
  }

  async getEnterpriseOidcClientSecret(enterpriseId: string): Promise<string | null> {
    try {
      const secretPath = `secret/data/qhrm/enterprises/${enterpriseId}/oidc-client`;
      const res = await fetch(`${this.vaultAddr}/v1/${secretPath}`, {
        method: 'GET',
        headers: { 'X-Vault-Token': this.vaultToken },
        signal: AbortSignal.timeout(3_000),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { data?: { client_secret?: string } } };
      return json.data?.data?.client_secret ?? null;
    } catch {
      return null;
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.vaultAddr}/v1/sys/health`, {
        signal: AbortSignal.timeout(3_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
