-- Migration 0003: Move Encrypted HR Documents from PostgreSQL Blobs to S3/RustFS Object Storage + Vault KMS Metadata

ALTER TABLE hr_documents ADD COLUMN IF NOT EXISTS storage_bucket VARCHAR(120) NOT NULL DEFAULT 'qhrm-vault';
ALTER TABLE hr_documents ADD COLUMN IF NOT EXISTS object_key VARCHAR(512) NOT NULL DEFAULT '';
ALTER TABLE hr_documents ADD COLUMN IF NOT EXISTS kms_key_ref VARCHAR(255) NOT NULL DEFAULT 'vault:secret/data/qhrm/enterprises';

-- Physically eliminate binary ciphertext storage from PostgreSQL; DB stores metadata + object_key + iv + auth_tag only
ALTER TABLE hr_documents DROP COLUMN IF EXISTS ciphertext_base64;

CREATE INDEX IF NOT EXISTS idx_hr_documents_enterprise_employee ON hr_documents (enterprise_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_enterprise_created ON audit_logs (enterprise_id, created_at DESC);
