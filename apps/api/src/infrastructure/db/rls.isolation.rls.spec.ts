import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { runMigrations } from './migrate';
import { TENANT_SCOPED_TABLES } from './rls.sql';
import { ObjectStorageService } from '../storage/object-storage.service';
import { VaultKmsService } from '../storage/vault-kms.service';
import { decryptWithKey, encryptWithKey } from '../../contexts/core-hr/domain/document-vault';

const ADMIN_URL =
  process.env.DATABASE_ADMIN_URL ?? 'postgres://qhrm_admin:qhrm_admin_password@localhost:5439/qhrm';
const APP_URL =
  process.env.DATABASE_URL ?? 'postgres://qhrm_app:qhrm_app_password@localhost:5439/qhrm';

describe('Enterprise Production Verification — Versioned Migrations, Immutable Audit Logs, S3 + Vault KMS & PostgreSQL RLS', () => {
  let adminPool: Pool;
  let appPool: Pool;
  const objectStorage = new ObjectStorageService();
  const vaultKms = new VaultKmsService();

  const entA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const entB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const leA = 'aaaaaaaa-1111-4aaa-8aaa-aaaaaaaaaaaa';
  const leB = 'bbbbbbbb-1111-4bbb-8bbb-bbbbbbbbbbbb';
  const empA = 'aaaaaaaa-2222-4aaa-8aaa-aaaaaaaaaaaa';
  const empB = 'bbbbbbbb-2222-4bbb-8bbb-bbbbbbbbbbbb';

  async function purgeTestEnterprises() {
    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.allow_audit_purge', 'true', true)`);
      await client.query(`DELETE FROM enterprises WHERE id IN ($1, $2)`, [entA, entB]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    await runMigrations(ADMIN_URL);
    adminPool = new Pool({ connectionString: ADMIN_URL });
    appPool = new Pool({ connectionString: APP_URL });

    await purgeTestEnterprises();

    await adminPool.query(
      `INSERT INTO enterprises (id, slug, name, expires_at, grace_ends_at, allowed_modules, allowed_email_domains)
       VALUES
         ($1, 'rls-test-a', 'Enterprise A', NOW() + INTERVAL '1 year', NOW() + INTERVAL '372 days', '["CORE_HR","ATTENDANCE_LEAVE","PAYROLL"]'::jsonb, '["a.vn"]'::jsonb),
         ($2, 'rls-test-b', 'Enterprise B', NOW() + INTERVAL '1 year', NOW() + INTERVAL '372 days', '["CORE_HR","ATTENDANCE_LEAVE","PAYROLL"]'::jsonb, '["b.vn"]'::jsonb)`,
      [entA, entB],
    );

    await adminPool.query(
      `INSERT INTO legal_entities (id, enterprise_id, code, name, tax_code, is_default)
       VALUES
         ($1, $3, 'A-HQ', 'Entity A HQ', '0100000001', true),
         ($2, $4, 'B-HQ', 'Entity B HQ', '0200000002', true)`,
      [leA, leB, entA, entB],
    );

    await adminPool.query(
      `INSERT INTO employees (
         id, enterprise_id, legal_entity_id, employee_code, email,
         first_name, last_name, job_title, role, status, hire_date, national_id, phone
       )
       VALUES
         ($1, $3, $5, 'A-001', 'a@a.vn', 'An', 'Nguyễn', 'Engineer', 'EMPLOYEE', 'ACTIVE', '2025-01-01', '079291111111', '0909111111'),
         ($2, $4, $6, 'B-001', 'b@b.vn', 'Bình', 'Trần', 'Engineer', 'EMPLOYEE', 'ACTIVE', '2025-01-01', '079292222222', '0909222222')`,
      [empA, empB, entA, entB, leA, leB],
    );

    await adminPool.query(
      `INSERT INTO hr_documents (
         enterprise_id, legal_entity_id, employee_id, category, file_name, mime_type,
         uploaded_by, algorithm, storage_bucket, object_key, kms_key_ref, iv_hex, auth_tag_hex, sha256, byte_length, preview_summary
       )
       VALUES
         ($1, $3, $5, 'CONTRACT', 'HDLD_A.pdf', 'application/pdf', 'hr@a.vn', 'AES-256-GCM', 'qhrm-vault', 'enterprises/a/doc.enc', 'vault:a#v1', 'aa', 'bb', 'shaA', 10, 'Doc A'),
         ($2, $4, $6, 'CONTRACT', 'HDLD_B.pdf', 'application/pdf', 'hr@b.vn', 'AES-256-GCM', 'qhrm-vault', 'enterprises/b/doc.enc', 'vault:b#v1', 'cc', 'dd', 'shaB', 10, 'Doc B')`,
      [entA, entB, leA, leB, empA, empB],
    );

    await adminPool.query(
      `INSERT INTO attendance_confirmations (enterprise_id, legal_entity_id, employee_id, period, worked_days, status)
       VALUES
         ($1, $3, $5, '2026-12', 22.00, 'CONFIRMED'),
         ($2, $4, $6, '2026-12', 21.00, 'PENDING_CONFIRMATION')`,
      [entA, entB, leA, leB, empA, empB],
    );

    await adminPool.query(
      `INSERT INTO payslip_password_policies (enterprise_id, rule, custom_hint)
       VALUES
         ($1, 'CCCD', 'Mật khẩu A là CCCD'),
         ($2, 'PHONE', 'Mật khẩu B là SĐT')`,
      [entA, entB],
    );

    await adminPool.query(
      `INSERT INTO email_dispatch_logs (enterprise_id, employee_id, email_type, recipient_email, subject, body_text)
       VALUES
         ($1, $3, 'PAYSLIP_PDF', 'a@a.vn', 'Payslip A', 'Body A'),
         ($2, $4, 'PAYSLIP_PDF', 'b@b.vn', 'Payslip B', 'Body B')`,
      [entA, entB, empA, empB],
    );

    await adminPool.query(
      `INSERT INTO audit_logs (enterprise_id, actor_email, actor_role, action, resource_type, ip_address)
       VALUES
         ($1, 'hr@a.vn', 'ENTITY_HR_ADMIN', 'document:preview', 'hr_documents', '10.0.0.1'),
         ($2, 'hr@b.vn', 'ENTITY_HR_ADMIN', 'payroll:lock', 'payroll_runs', '10.0.0.2')`,
      [entA, entB],
    );
  });

  afterAll(async () => {
    if (adminPool) {
      await purgeTestEnterprises();
      await adminPool.end();
    }
    if (appPool) {
      await appPool.end();
    }
  });

  it('tracks versioned migrations in __qhrm_migrations with checksums and skips re-applying idempotently', async () => {
    const secondRun = await runMigrations(ADMIN_URL);
    expect(secondRun.applied).toEqual([]);
    expect(secondRun.skipped).toContain('0001_initial_schema.sql');
    expect(secondRun.skipped).toContain('0002_rls_and_immutable_audit.sql');
    expect(secondRun.skipped).toContain('0003_hr_documents_object_storage_vault.sql');
    expect(secondRun.skipped).toContain('0004_enterprise_production_hardening.sql');
    expect(secondRun.skipped).toContain('0005_work_shifts_unique_and_prod_cleanliness.sql');
    expect(secondRun.skipped).toContain('0006_phase_b_self_service_operations.sql');

    const migRows = await adminPool.query<{ filename: string; checksum: string }>(
      `SELECT filename, checksum FROM public.__qhrm_migrations ORDER BY filename`,
    );
    expect(migRows.rows.length).toBeGreaterThanOrEqual(6);
    expect(migRows.rows.every((r) => r.checksum.length === 64)).toBe(true);
  });

  it('enforces immutable audit_logs at DB level (blocks UPDATE & DELETE via trigger and qhrm_app grants)', async () => {
    // 1. Even admin cannot UPDATE or DELETE audit_logs without explicit break-glass setting
    await expect(
      adminPool.query(`UPDATE audit_logs SET action = 'tampered' WHERE enterprise_id = $1`, [entA]),
    ).rejects.toThrow(/audit_logs is immutable/i);

    await expect(
      adminPool.query(`DELETE FROM audit_logs WHERE enterprise_id = $1`, [entA]),
    ).rejects.toThrow(/audit_logs is immutable/i);

    // 2. Runtime qhrm_app role can INSERT & SELECT own Enterprise audit_logs, never UPDATE/DELETE
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_enterprise_id', $1, true)`, [entA]);

      const readRes = await client.query<{ enterprise_id: string; ip_address: string }>(
        `SELECT enterprise_id, ip_address FROM audit_logs`,
      );
      expect(readRes.rows).toHaveLength(1);
      expect(readRes.rows[0].enterprise_id).toBe(entA);
      expect(readRes.rows[0].ip_address).toBe('10.0.0.1');

      await expect(
        client.query(`DELETE FROM audit_logs`),
      ).rejects.toThrow(/permission denied|immutable/i);

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('verifies hr_documents has ZERO binary column in Postgres and round-trips real Vault KMS + RustFS S3', async () => {
    // Verify ciphertext_base64 was physically dropped from Postgres
    const binaryCol = await adminPool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'hr_documents' AND column_name = 'ciphertext_base64'`,
    );
    expect(binaryCol.rows).toHaveLength(0);

    // Provision distinct per-Enterprise 256-bit keys from REAL HashiCorp Vault
    const keyA = await vaultKms.getOrCreateEnterpriseKey(entA);
    const keyB = await vaultKms.getOrCreateEnterpriseKey(entB);
    expect(keyA.key.length).toBe(32);
    expect(keyA.key.equals(keyB.key)).toBe(false);
    expect(keyA.kmsKeyRef).toContain('vault:secret/data/qhrm/enterprises/');

    // Encrypt with Enterprise A's Vault key, upload ciphertext to REAL RustFS S3, fetch back & decrypt
    const secretPayload = Buffer.from('Hợp đồng bảo mật S3 + HashiCorp Vault KMS — Enterprise A', 'utf8');
    const encrypted = encryptWithKey(secretPayload, keyA.key);
    const objectKey = objectStorage.buildDocumentObjectKey(entA, empA, 'rls-s3-test');

    await objectStorage.putEncryptedObject(objectKey, encrypted.ciphertext);
    const fetchedCiphertext = await objectStorage.getEncryptedObject(objectKey);

    // Ciphertext in S3 must NOT contain plaintext
    expect(fetchedCiphertext.toString('utf8')).not.toContain('Enterprise A');

    // Decrypting with Enterprise A's Vault key succeeds
    const decrypted = decryptWithKey(fetchedCiphertext, encrypted.ivHex, encrypted.authTagHex, keyA.key);
    expect(decrypted.toString('utf8')).toBe('Hợp đồng bảo mật S3 + HashiCorp Vault KMS — Enterprise A');

    // Decrypting Enterprise A's S3 object with Enterprise B's Vault key MUST fail cryptographically
    expect(() =>
      decryptWithKey(fetchedCiphertext, encrypted.ivHex, encrypted.authTagHex, keyB.key),
    ).toThrow();
  });

  it('verifies PostgreSQL catalog: all 19 tenant tables have ENABLE+FORCE RLS and fail closed under qhrm_app', async () => {
    const rlsRes = await adminPool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT relname, relrowsecurity, relforcerowsecurity
       FROM pg_class
       WHERE relname = ANY($1::text[])`,
      [Array.from(TENANT_SCOPED_TABLES)],
    );
    expect(rlsRes.rows.length).toBe(TENANT_SCOPED_TABLES.length);
    for (const row of rlsRes.rows) {
      expect(row.relrowsecurity, `${row.relname} ENABLE RLS`).toBe(true);
      expect(row.relforcerowsecurity, `${row.relname} FORCE RLS`).toBe(true);
    }

    // Cross-tenant SELECT isolation & fail-closed check under qhrm_app
    const client = await appPool.connect();
    try {
      const unsetRes = await client.query(`SELECT id FROM hr_documents`);
      expect(unsetRes.rows).toHaveLength(0);

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_enterprise_id', $1, true)`, [entA]);
      const docs = await client.query<{ enterprise_id: string; object_key: string }>(
        `SELECT enterprise_id, object_key FROM hr_documents`,
      );
      expect(docs.rows).toHaveLength(1);
      expect(docs.rows[0].enterprise_id).toBe(entA);
      expect(docs.rows[0].object_key).toBe('enterprises/a/doc.enc');

      // WITH CHECK rejects cross-enterprise insert
      await expect(
        client.query(
          `INSERT INTO hr_documents (enterprise_id, legal_entity_id, employee_id, category, file_name, mime_type, uploaded_by, storage_bucket, object_key, kms_key_ref, iv_hex, auth_tag_hex, sha256, byte_length, preview_summary)
           VALUES ($1, $2, $3, 'CONTRACT', 'hack.pdf', 'application/pdf', 'a@a.vn', 'qhrm-vault', 'hack', 'vault:hack', 'aa', 'bb', 'dd', 5, 'hack')`,
          [entB, leB, empB],
        ),
      ).rejects.toThrow(/row-level security/i);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
