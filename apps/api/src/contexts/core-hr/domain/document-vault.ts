import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { HrDocumentCategory, SystemRole } from '@qhrm/shared';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.doc', '.docx']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

export interface EncryptedBinaryEnvelope {
  algorithm: 'AES-256-GCM';
  ivHex: string;
  authTagHex: string;
  ciphertext: Buffer;
  sha256: string;
  byteLength: number;
}

export interface EncryptedDocumentPayload {
  algorithm: 'AES-256-GCM';
  ivHex: string;
  authTagHex: string;
  ciphertextBase64: string;
  sha256: string;
  byteLength: number;
}

export const MAX_HR_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB hard upload ceiling

export function validateHrDocumentUpload(
  fileName: string,
  mimeType: string,
): { valid: true; extension: string } | { valid: false; reason: string } {
  const lower = fileName.trim().toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';

  if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIMES.has(mimeType)) {
    return {
      valid: false,
      reason: 'Chỉ hỗ trợ upload file mềm định dạng PDF (.pdf) hoặc Word (.doc, .docx).',
    };
  }
  return { valid: true, extension: ext };
}

/**
 * Verifies upload size ceiling and binary magic header bytes to prevent polyglot/spoofed uploads:
 * - .pdf  -> "%PDF-"
 * - .docx -> "PK\x03\x04" (OOXML ZIP container)
 * - .doc  -> "\xD0\xCF\x11\xE0" (OLE2 Compound File Binary)
 */
export function validateDocumentBinary(
  buffer: Buffer,
  extension: string,
): { valid: true } | { valid: false; reason: string } {
  if (buffer.length === 0) {
    return { valid: false, reason: 'Tệp tải lên rỗng (0 bytes).' };
  }
  if (buffer.length > MAX_HR_DOCUMENT_BYTES) {
    return { valid: false, reason: 'Dung lượng tệp vượt quá giới hạn 10 MB.' };
  }
  const ext = extension.toLowerCase();
  if (ext === '.pdf') {
    if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return { valid: false, reason: 'Nội dung tệp không khớp chữ ký nhị phân chuẩn PDF (%PDF-).' };
    }
  } else if (ext === '.docx') {
    if (
      buffer.length < 4 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 ||
      buffer[3] !== 0x04
    ) {
      return { valid: false, reason: 'Nội dung tệp không khớp chuẩn Word OpenXML (.docx).' };
    }
  } else if (ext === '.doc') {
    if (
      buffer.length < 4 ||
      buffer[0] !== 0xd0 ||
      buffer[1] !== 0xcf ||
      buffer[2] !== 0x11 ||
      buffer[3] !== 0xe0
    ) {
      return { valid: false, reason: 'Nội dung tệp không khớp chuẩn Word nhị phân (.doc).' };
    }
  }
  return { valid: true };
}

export function encryptWithKey(plainBuffer: Buffer, key32Bytes: Buffer): EncryptedBinaryEnvelope {
  if (key32Bytes.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte (256-bit) Enterprise KMS key.');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key32Bytes, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const sha256 = createHash('sha256').update(plainBuffer).digest('hex');

  return {
    algorithm: 'AES-256-GCM',
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertext,
    sha256,
    byteLength: plainBuffer.length,
  };
}

export function decryptWithKey(
  ciphertext: Buffer,
  ivHex: string,
  authTagHex: string,
  key32Bytes: Buffer,
): Buffer {
  if (key32Bytes.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte (256-bit) Enterprise KMS key.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key32Bytes, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function deriveEnterpriseKey(enterpriseId: string, masterKey: string): Buffer {
  return createHash('sha256').update(`${masterKey}:${enterpriseId}:qhrm-doc-vault`).digest();
}

export function encryptDocumentBuffer(
  plainBuffer: Buffer,
  enterpriseId: string,
  masterKey = process.env.DOCUMENT_VAULT_MASTER_KEY ?? 'qhrm-local-vault-master-key-v1',
): EncryptedDocumentPayload {
  const env = encryptWithKey(plainBuffer, deriveEnterpriseKey(enterpriseId, masterKey));
  return {
    algorithm: env.algorithm,
    ivHex: env.ivHex,
    authTagHex: env.authTagHex,
    ciphertextBase64: env.ciphertext.toString('base64'),
    sha256: env.sha256,
    byteLength: env.byteLength,
  };
}

export function decryptDocumentBuffer(
  payload: EncryptedDocumentPayload,
  enterpriseId: string,
  masterKey = process.env.DOCUMENT_VAULT_MASTER_KEY ?? 'qhrm-local-vault-master-key-v1',
): Buffer {
  return decryptWithKey(
    Buffer.from(payload.ciphertextBase64, 'base64'),
    payload.ivHex,
    payload.authTagHex,
    deriveEnterpriseKey(enterpriseId, masterKey),
  );
}

/**
 * Copy/Export protection policy: normal employees, line managers, and payroll staff
 * can never download/copy raw HR documents out of the vault.
 */
export function canDownloadRawDocument(role: SystemRole): boolean {
  return role === 'TENANT_ADMIN' || role === 'ENTITY_HR_ADMIN';
}

export interface DocumentComplianceInput {
  employeeStatus: 'ACTIVE' | 'TERMINATED';
  uploadedCategories: HrDocumentCategory[];
  requiresSalaryDecision?: boolean;
  requiresAppointmentDecision?: boolean;
}

export interface DocumentComplianceResult {
  isCompliant: boolean;
  requiredCategories: HrDocumentCategory[];
  missingCategories: HrDocumentCategory[];
  severity: 'OK' | 'WARNING' | 'CRITICAL';
}

export function auditEmployeeDocuments(input: DocumentComplianceInput): DocumentComplianceResult {
  const required: HrDocumentCategory[] = ['CONTRACT', 'ID_CARD'];
  if (input.employeeStatus === 'TERMINATED') {
    required.push('OFFBOARDING_DOSSIER');
  }
  if (input.requiresSalaryDecision) {
    required.push('SALARY_DECISION');
  }
  if (input.requiresAppointmentDecision) {
    required.push('APPOINTMENT_DECISION');
  }

  const uploaded = new Set(input.uploadedCategories);
  const missing = required.filter((cat) => !uploaded.has(cat));

  return {
    isCompliant: missing.length === 0,
    requiredCategories: required,
    missingCategories: missing,
    severity:
      missing.includes('CONTRACT') || missing.includes('OFFBOARDING_DOSSIER')
        ? 'CRITICAL'
        : missing.length > 0
          ? 'WARNING'
          : 'OK',
  };
}
