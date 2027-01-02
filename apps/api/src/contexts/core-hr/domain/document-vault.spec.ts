import { describe, it, expect } from 'vitest';
import {
  validateHrDocumentUpload,
  validateDocumentBinary,
  encryptDocumentBuffer,
  decryptDocumentBuffer,
  canDownloadRawDocument,
  auditEmployeeDocuments,
} from './document-vault';

describe('Encrypted HR Document Vault & Missing-File Compliance Checker', () => {
  it('accepts PDF and Word (.doc, .docx) uploads and rejects unsafe file types', () => {
    expect(validateHrDocumentUpload('HDLD-QTS-001.pdf', 'application/pdf').valid).toBe(true);
    expect(
      validateHrDocumentUpload(
        'Quyet-dinh-tang-luong.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ).valid,
    ).toBe(true);
    expect(validateHrDocumentUpload('Phu-luc.doc', 'application/msword').valid).toBe(true);
    expect(validateHrDocumentUpload('script.exe', 'application/octet-stream').valid).toBe(false);
  });

  it('encrypts files with AES-256-GCM per Enterprise and prevents cross-Enterprise decryption', () => {
    const plain = Buffer.from('Hợp đồng lao động bảo mật - QTS-001', 'utf8');
    const encrypted = encryptDocumentBuffer(plain, 'ent-qts', 'master-test-key');

    expect(encrypted.ciphertextBase64).not.toContain('QTS-001');
    const decrypted = decryptDocumentBuffer(encrypted, 'ent-qts', 'master-test-key');
    expect(decrypted.toString('utf8')).toBe('Hợp đồng lao động bảo mật - QTS-001');

    expect(() => decryptDocumentBuffer(encrypted, 'ent-other', 'master-test-key')).toThrow();
  });

  it('blocks normal employees and line managers from exporting/copying raw documents', () => {
    expect(canDownloadRawDocument('TENANT_ADMIN')).toBe(true);
    expect(canDownloadRawDocument('ENTITY_HR_ADMIN')).toBe(true);
    expect(canDownloadRawDocument('EMPLOYEE')).toBe(false);
    expect(canDownloadRawDocument('LINE_MANAGER')).toBe(false);
    expect(canDownloadRawDocument('PAYROLL_ADMIN')).toBe(false);
  });

  it('automatically flags missing required HR files per employee status', () => {
    const incompleteActive = auditEmployeeDocuments({
      employeeStatus: 'ACTIVE',
      uploadedCategories: ['CONTRACT'],
    });
    expect(incompleteActive.isCompliant).toBe(false);
    expect(incompleteActive.missingCategories).toContain('ID_CARD');

    const incompleteOffboarded = auditEmployeeDocuments({
      employeeStatus: 'TERMINATED',
      uploadedCategories: ['CONTRACT', 'ID_CARD'],
    });
    expect(incompleteOffboarded.isCompliant).toBe(false);
    expect(incompleteOffboarded.missingCategories).toContain('OFFBOARDING_DOSSIER');

    const compliant = auditEmployeeDocuments({
      employeeStatus: 'ACTIVE',
      uploadedCategories: ['CONTRACT', 'ID_CARD', 'SALARY_DECISION'],
    });
    expect(compliant.isCompliant).toBe(true);
    expect(compliant.missingCategories).toEqual([]);
  });

  it('rejects spoofed binaries whose magic header bytes do not match .pdf / .docx / .doc', () => {
    expect(validateDocumentBinary(Buffer.from('%PDF-1.7\nhello'), '.pdf').valid).toBe(true);
    expect(validateDocumentBinary(Buffer.from('<html>not a pdf</html>'), '.pdf').valid).toBe(false);
    expect(validateDocumentBinary(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14]), '.docx').valid).toBe(true);
    expect(validateDocumentBinary(Buffer.from('plain text'), '.docx').valid).toBe(false);
    expect(validateDocumentBinary(Buffer.alloc(0), '.pdf').valid).toBe(false);
  });

  it('accepts scanned ID/dependent images (.jpg, .png, .webp) with strict magic-byte validation', () => {
    expect(validateHrDocumentUpload('cccd-front.jpg', 'image/jpeg').valid).toBe(true);
    expect(validateHrDocumentUpload('giay-khai-sinh.png', 'image/png').valid).toBe(true);
    expect(validateHrDocumentUpload('cccd.webp', 'image/webp').valid).toBe(true);
    expect(validateHrDocumentUpload('fake.svg', 'image/svg+xml').valid).toBe(false);

    expect(validateDocumentBinary(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), '.jpg').valid).toBe(true);
    expect(validateDocumentBinary(Buffer.from('not-a-jpeg'), '.jpg').valid).toBe(false);
    expect(
      validateDocumentBinary(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), '.png').valid,
    ).toBe(true);
    expect(validateDocumentBinary(Buffer.from('RIFF1234WEBP'), '.webp').valid).toBe(true);
    expect(validateDocumentBinary(Buffer.from('RIFF1234AVI '), '.webp').valid).toBe(false);
  });
});
