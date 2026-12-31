import { describe, it, expect } from 'vitest';
import {
  resolvePayslipPdfPassword,
  buildPayslipEmailBrief,
  generatePasswordProtectedPayslipPdf,
} from './payslip-pdf-security';

describe('Password-Protected PDF Payslip & Configurable Email Template', () => {
  const employee = {
    employeeCode: 'QTS-005',
    fullName: 'Phạm Khánh Linh',
    email: 'linh.pham@qtstech.vn',
    nationalId: '079295001234',
    phone: '0909123456',
  };

  it('defaults PDF password to CCCD and supports customizable password rules with matching email hint', () => {
    const cccdRule = resolvePayslipPdfPassword(employee, { rule: 'CCCD' });
    expect(cccdRule.password).toBe('079295001234');
    expect(cccdRule.hintText).toContain('CCCD');

    const phoneRule = resolvePayslipPdfPassword(employee, { rule: 'PHONE' });
    expect(phoneRule.password).toBe('0909123456');
    expect(phoneRule.hintText).toContain('Số điện thoại');

    const customRule = resolvePayslipPdfPassword(employee, {
      rule: 'CUSTOM_PREFIX_CCCD',
      customPrefix: 'QTS@',
      customHint: 'Mật khẩu là QTS@ + 6 số cuối CCCD của bạn',
    });
    expect(customRule.password).toBe('QTS@001234');
    expect(customRule.hintText).toBe('Mật khẩu là QTS@ + 6 số cuối CCCD của bạn');
  });

  it('builds a personal payslip email containing the configured password instruction', () => {
    const email = buildPayslipEmailBrief({
      employee,
      legalEntityName: 'QTS Tech',
      periodMonth: 12,
      periodYear: 2026,
      policy: { rule: 'PHONE' },
    });
    expect(email.to).toBe('linh.pham@qtstech.vn');
    expect(email.subject).toContain('12/2026');
    expect(email.bodyText).toContain('Số điện thoại');
    expect(email.attachmentFileName).toBe('PhieuLuong_QTS-005_2026-12.pdf');
  });

  it('generates a real encrypted PDF binary with embedded Vietnamese Unicode font protected by userPassword', async () => {
    const pdfBuffer = await generatePasswordProtectedPayslipPdf({
      employeeCode: employee.employeeCode,
      employeeName: 'Phạm Khánh Linh — Kỹ sư Phần mềm',
      legalEntityName: 'Công ty Cổ phần Công nghệ QTS (TP. Hồ Chí Minh)',
      periodLabel: '12/2026',
      workedDays: 22,
      paidLeaveDays: 1,
      baseSalaryVnd: 38_000_000,
      overtimePayVnd: 1_200_000,
      taxableAllowanceVnd: 1_500_000,
      nonTaxableAllowanceVnd: 730_000,
      grossIncomeVnd: 41_430_000,
      employeeBhxhVnd: 3_040_000,
      employeeBhytVnd: 570_000,
      employeeBhtnVnd: 380_000,
      employeeInsuranceVnd: 3_990_000,
      taxableIncomeVnd: 25_710_000,
      pitVnd: 3_492_000,
      netPayVnd: 33_948_000,
      userPassword: employee.nationalId,
    });

    expect(pdfBuffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuffer.includes(Buffer.from('/Encrypt'))).toBe(true);
    // Embedded TrueType Unicode font (BeVietnamPro / DejaVuSans) instead of default Helvetica
    expect(pdfBuffer.includes(Buffer.from('/FontDescriptor'))).toBe(true);
    expect(pdfBuffer.includes(Buffer.from('/Type0'))).toBe(true);
    expect(pdfBuffer.length).toBeGreaterThan(15_000);
  });
});
