import { describe, expect, it } from 'vitest';
import {
  computeDocumentSha256,
  detectLifecycleAlerts,
  hashOtpCode,
  renderDocumentTemplate,
  verifyOtpCodeHash,
} from './contract-template-engine';

describe('Lifecycle Document Templates, OTP e-Sign Seal & Expiry Alerts (Wave 2)', () => {
  it('renders Vietnamese contract template variables cleanly and hashes OTPs timing-safely', () => {
    const body = renderDocumentTemplate(
      'HĐLĐ của {{employeeName}} ({{employeeCode}}) tại {{legalEntityName}} — Lương {{baseSalaryFormatted}}',
      {
        employeeCode: 'QTS-001',
        employeeName: 'Nguyễn Văn An',
        employeeEmail: 'an@qtsgroup.vn',
        nationalId: '001095001234',
        phone: '0912345678',
        jobTitle: 'Kỹ sư Phần mềm',
        departmentName: 'Khối Công nghệ',
        legalEntityName: 'Công ty CP QTS',
        legalEntityTaxCode: '0109998888',
        legalEntityAddress: 'Hà Nội',
        baseSalaryVnd: 25_000_000,
        taxableAllowanceVnd: 1_000_000,
        nonTaxableAllowanceVnd: 730_000,
        contractType: 'FIXED_TERM_12M',
        hireDate: '2027-01-02',
        effectiveDate: '2027-01-02',
      },
    );
    expect(body).toContain('Nguyễn Văn An (QTS-001)');
    expect(body).toContain('Công ty CP QTS');
    expect(body).toContain('VNĐ');

    const hash = hashOtpCode('env-123', '482910');
    expect(verifyOtpCodeHash('env-123', '482910', hash)).toBe(true);
    expect(verifyOtpCodeHash('env-123', '000000', hash)).toBe(false);
    expect(computeDocumentSha256(body)).toHaveLength(64);
  });

  it('detects 30-day contract expiry, probation end, and missing bank/CCCD compliance risks', () => {
    const alerts = detectLifecycleAlerts({
      todayIso: '2027-01-02',
      employees: [
        {
          id: 'e1',
          employeeCode: 'QTS-01',
          fullName: 'Trần Bình',
          status: 'ACTIVE',
          legalEntityName: 'QTS',
          nationalId: '001095001234',
          bankAccountNumber: null,
          contractType: 'PROBATION',
          contractEndDate: '2027-01-07',
        },
        {
          id: 'e2',
          employeeCode: 'QTS-02',
          fullName: 'Lê Chi',
          status: 'ACTIVE',
          legalEntityName: 'QTS',
          nationalId: '001095005678',
          bankAccountNumber: '1903555888999',
          contractType: 'FIXED_TERM_12M',
          contractEndDate: '2027-01-25',
        },
      ],
    });

    expect(alerts.some((a) => a.employeeCode === 'QTS-01' && a.alertType === 'PROBATION_ENDING' && a.severity === 'HIGH')).toBe(true);
    expect(alerts.some((a) => a.employeeCode === 'QTS-01' && a.alertType === 'MISSING_BANK_ACCOUNT')).toBe(true);
    expect(alerts.some((a) => a.employeeCode === 'QTS-02' && a.alertType === 'CONTRACT_EXPIRING' && a.severity === 'MEDIUM')).toBe(true);
  });
});
