import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

export interface EnterpriseKmsKey {
  key: Buffer;
  kmsKeyRef: string;
}

/**
 * HashiCorp Vault KMS Adapter for Per-Enterprise AES-256-GCM Document Encryption Keys.
 * Every Enterprise gets its own cryptographically isolated 256-bit key stored in Vault KV v2.
 * Zero fallback to a shared global key across Enterprises.
 */
@Injectable()
export class VaultKmsService {
  private readonly vaultAddr: string;
  private readonly vaultToken: string;
  private readonly keyCache = new Map<string, { value: EnterpriseKmsKey; expiresAt: number }>();

  constructor(config?: { vaultAddr?: string; vaultToken?: string }) {
    this.vaultAddr = (config?.vaultAddr ?? process.env.VAULT_ADDR ?? 'http://127.0.0.1:8209').replace(
      /\/$/,
      '',
    );
    this.vaultToken = config?.vaultToken ?? process.env.VAULT_TOKEN ?? 'qhrm-vault-dev-token';
  }

  async getOrCreateEnterpriseKey(enterpriseId: string): Promise<EnterpriseKmsKey> {
    const cached = this.keyCache.get(enterpriseId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const secretPath = `secret/data/qhrm/enterprises/${enterpriseId}/doc-vault-key`;
    const url = `${this.vaultAddr}/v1/${secretPath}`;

    const getRes = await fetch(url, {
      method: 'GET',
      headers: { 'X-Vault-Token': this.vaultToken },
      signal: AbortSignal.timeout(5_000),
    });

    if (getRes.ok) {
      const json = (await getRes.json()) as {
        data?: { data?: { key_b64?: string }; metadata?: { version?: number } };
      };
      const keyB64 = json.data?.data?.key_b64;
      const version = json.data?.metadata?.version ?? 1;
      if (!keyB64) {
        throw new Error(`Vault secret at ${secretPath} is missing key_b64.`);
      }
      const result: EnterpriseKmsKey = {
        key: Buffer.from(keyB64, 'base64'),
        kmsKeyRef: `vault:${secretPath}#v${version}`,
      };
      this.keyCache.set(enterpriseId, { value: result, expiresAt: Date.now() + 5 * 60_000 });
      return result;
    }

    if (getRes.status !== 404) {
      throw new Error(`HashiCorp Vault read failed (${getRes.status}): ${await getRes.text()}`);
    }

    // Provision a fresh 256-bit key dedicated to this Enterprise
    const freshKey = randomBytes(32);
    const putRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Vault-Token': this.vaultToken,
      },
      body: JSON.stringify({
        data: {
          key_b64: freshKey.toString('base64'),
          enterprise_id: enterpriseId,
          created_at: new Date().toISOString(),
        },
      }),
      signal: AbortSignal.timeout(5_000),
    });

    if (!putRes.ok) {
      throw new Error(`HashiCorp Vault key provisioning failed (${putRes.status}): ${await putRes.text()}`);
    }

    const putJson = (await putRes.json()) as { data?: { version?: number } };
    const version = putJson.data?.version ?? 1;
    const result: EnterpriseKmsKey = {
      key: freshKey,
      kmsKeyRef: `vault:${secretPath}#v${version}`,
    };
    this.keyCache.set(enterpriseId, { value: result, expiresAt: Date.now() + 5 * 60_000 });
    return result;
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
