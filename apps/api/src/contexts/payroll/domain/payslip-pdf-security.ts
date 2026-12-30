import PDFDocument from 'pdfkit';
import type { PayslipPasswordRule } from '@qhrm/shared';

export interface PayslipPasswordPolicy {
  rule: PayslipPasswordRule;
  customPrefix?: string;
  customHint?: string;
}

export interface EmployeeIdentityForPdf {
  employeeCode: string;
  fullName: string;
  email: string;
  nationalId: string; // CCCD
  phone: string;
}

export function resolvePayslipPdfPassword(
  employee: EmployeeIdentityForPdf,
  policy: PayslipPasswordPolicy,
): { password: string; hintText: string } {
  switch (policy.rule) {
    case 'PHONE':
      return {
        password: employee.phone,
        hintText:
          policy.customHint?.trim() ||
          'Mật khẩu mở file PDF là Số điện thoại cá nhân bạn đã đăng ký với Phòng Nhân sự.',
      };
    case 'EMPLOYEE_CODE':
      return {
        password: employee.employeeCode,
        hintText:
          policy.customHint?.trim() ||
          'Mật khẩu mở file PDF là Mã nhân viên của bạn (viết hoa, ví dụ QTS-001).',
      };
    case 'CUSTOM_PREFIX_CCCD': {
      const prefix = policy.customPrefix ?? 'QTS@';
      const last6 = employee.nationalId.slice(-6);
      return {
        password: `${prefix}${last6}`,
        hintText:
          policy.customHint?.trim() ||
          `Mật khẩu mở file PDF là "${prefix}" ghép với 6 số cuối CCCD của bạn.`,
      };
    }
    case 'CCCD':
    default:
      return {
        password: employee.nationalId,
        hintText:
          policy.customHint?.trim() ||
          'Mật khẩu mở file PDF là số CCCD (12 số) của bạn.',
      };
  }
}

export function buildPayslipEmailBrief(params: {
  employee: EmployeeIdentityForPdf;
  legalEntityName: string;
  periodMonth: number;
  periodYear: number;
  policy: PayslipPasswordPolicy;
}) {
  const { employee, legalEntityName, periodMonth, periodYear, policy } = params;
  const { password, hintText } = resolvePayslipPdfPassword(employee, policy);
  const mm = String(periodMonth).padStart(2, '0');

  return {
    to: employee.email,
    subject: `[${legalEntityName}] Phiếu lương bảo mật tháng ${mm}/${periodYear} — ${employee.employeeCode}`,
    attachmentFileName: `PhieuLuong_${employee.employeeCode}_${periodYear}-${mm}.pdf`,
    passwordRule: policy.rule,
    passwordHint: hintText,
    resolvedPasswordMasked: `${password.slice(0, 2)}${'*'.repeat(Math.max(2, password.length - 4))}${password.slice(-2)}`,
    bodyText: [
      `Kính gửi ${employee.fullName} (${employee.employeeCode}),`,
      ``,
      `Phòng Nhân sự / Tiền lương ${legalEntityName} gửi bạn Phiếu lương tháng ${mm}/${periodYear} dưới định dạng PDF có bảo vệ bằng mật khẩu.`,
      ``,
      `Hướng dẫn mở file: ${hintText}`,
      ``,
      `Lưu ý bảo mật: Thông tin thu nhập là bảo mật cá nhân, vui lòng không chia sẻ mật khẩu hoặc tệp đính kèm cho bên thứ ba.`,
    ].join('\n'),
  };
}

export interface PayslipPdfInput {
  employeeCode: string;
  employeeName: string;
  legalEntityName: string;
  periodLabel: string;
  workedDays: number;
  grossIncomeVnd: number;
  employeeInsuranceVnd: number;
  pitVnd: number;
  netPayVnd: number;
  userPassword: string;
}

function fmt(n: number): string {
  return `${Math.round(n).toLocaleString('en-US')} VND`;
}

export function generatePasswordProtectedPayslipPdf(input: PayslipPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      userPassword: input.userPassword,
      ownerPassword: `QHRM_OWNER_${input.employeeCode}_${Date.now()}`,
      permissions: {
        printing: 'highResolution',
        modifying: false,
        copying: false,
        annotating: false,
        fillingForms: false,
        contentAccessibility: true,
        documentAssembly: false,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(18).text('QHRM — CONFIDENTIAL PAYSLIP', { align: 'left' });
    doc.moveDown(0.3);
    doc.fontSize(11).fillColor('#475569').text(`${input.legalEntityName}  |  Period: ${input.periodLabel}`);
    doc.moveDown(1);

    doc.fillColor('#0f172a').fontSize(12).text(`Employee: ${input.employeeName} (${input.employeeCode})`);
    doc.text(`Worked Days: ${input.workedDays}`);
    doc.moveDown(1);

    doc.fontSize(11).text(`Gross Earnings:            ${fmt(input.grossIncomeVnd)}`);
    doc.text(`Mandatory Insurance:      -${fmt(input.employeeInsuranceVnd)}`);
    doc.text(`Personal Income Tax:      -${fmt(input.pitVnd)}`);
    doc.moveDown(0.6);
    doc.fontSize(14).text(`NET PAY:                   ${fmt(input.netPayVnd)}`);
    doc.moveDown(1.5);
    doc.fontSize(9).fillColor('#64748b').text('This PDF is encrypted and copy-protected by QHrm Payroll Engine.');

    doc.end();
  });
}
