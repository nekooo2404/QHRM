import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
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

export function resolveVietnameseFontPaths(): { regular: string; bold: string } {
  const candidates: Array<{ regular: string; bold: string }> = [
    // 1. Bundled BeVietnamPro OFL Unicode fonts (primary)
    {
      regular: resolve(__dirname, '../../../../assets/fonts/BeVietnamPro-Regular.ttf'),
      bold: resolve(__dirname, '../../../../assets/fonts/BeVietnamPro-Bold.ttf'),
    },
    {
      regular: resolve(process.cwd(), 'assets/fonts/BeVietnamPro-Regular.ttf'),
      bold: resolve(process.cwd(), 'assets/fonts/BeVietnamPro-Bold.ttf'),
    },
    {
      regular: resolve(process.cwd(), 'apps/api/assets/fonts/BeVietnamPro-Regular.ttf'),
      bold: resolve(process.cwd(), 'apps/api/assets/fonts/BeVietnamPro-Bold.ttf'),
    },
    // 2. npm dejavu-fonts-ttf fallback (guaranteed Unicode Vietnamese coverage)
    {
      regular: resolve(process.cwd(), 'node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf'),
      bold: resolve(process.cwd(), 'node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'),
    },
    {
      regular: resolve(process.cwd(), '../../node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf'),
      bold: resolve(process.cwd(), '../../node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'),
    },
  ];

  for (const c of candidates) {
    if (existsSync(c.regular) && existsSync(c.bold)) {
      return c;
    }
  }
  throw new Error(
    'Không tìm thấy font Unicode tiếng Việt (.ttf) cho PDF phiếu lương (BeVietnamPro / DejaVuSans).',
  );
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
  paidLeaveDays?: number;
  baseSalaryVnd?: number;
  overtimePayVnd?: number;
  taxableAllowanceVnd?: number;
  nonTaxableAllowanceVnd?: number;
  taxableAdjustmentVnd?: number;
  nonTaxableAdjustmentVnd?: number;
  deductionAdjustmentVnd?: number;
  grossIncomeVnd: number;
  employeeBhxhVnd?: number;
  employeeBhytVnd?: number;
  employeeBhtnVnd?: number;
  employeeInsuranceVnd: number;
  taxableIncomeVnd?: number;
  pitVnd: number;
  netPayVnd: number;
  userPassword: string;
}

function fmtVnd(n: number): string {
  return `${Math.round(n).toLocaleString('vi-VN')} ₫`;
}

export function generatePasswordProtectedPayslipPdf(input: PayslipPdfInput): Promise<Buffer> {
  const fonts = resolveVietnameseFontPaths();

  return new Promise((resolvePromise, rejectPromise) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      pdfVersion: '1.7ext3',
      userPassword: input.userPassword,
      ownerPassword: randomBytes(24).toString('hex'),
      permissions: {
        printing: 'highResolution',
        modifying: false,
        copying: false,
        annotating: false,
        fillingForms: false,
        contentAccessibility: true,
        documentAssembly: false,
      },
      info: {
        Title: `Phiếu lương ${input.employeeCode} — ${input.periodLabel}`,
        Author: input.legalEntityName,
        Subject: 'Phiếu lương bảo mật QHRM Enterprise',
      },
    });

    doc.registerFont('VN-Regular', fonts.regular);
    doc.registerFont('VN-Bold', fonts.bold);

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolvePromise(Buffer.concat(chunks)));
    doc.on('error', rejectPromise);

    // Header bar
    doc.font('VN-Bold').fontSize(17).fillColor('#0066cc').text('QHRM — PHIẾU LƯƠNG BẢO MẬT', { align: 'left' });
    doc.moveDown(0.25);
    doc
      .font('VN-Regular')
      .fontSize(10.5)
      .fillColor('#475569')
      .text(`${input.legalEntityName}  |  Kỳ lương: ${input.periodLabel}`);
    doc.moveDown(0.8);

    // Divider
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#cbd5e1').lineWidth(0.75).stroke();
    doc.moveDown(0.8);

    // Employee info
    doc.font('VN-Bold').fontSize(11.5).fillColor('#0f172a').text(`Họ và tên: ${input.employeeName} (${input.employeeCode})`);
    doc
      .font('VN-Regular')
      .fontSize(10.5)
      .fillColor('#334155')
      .text(
        `Ngày công thực tế: ${input.workedDays} ngày` +
          (typeof input.paidLeaveDays === 'number' ? `  ·  Nghỉ phép hưởng lương: ${input.paidLeaveDays} ngày` : ''),
      );
    doc.moveDown(1);

    const writeRow = (label: string, value: string, options?: { bold?: boolean; color?: string }) => {
      const y = doc.y;
      doc
        .font(options?.bold ? 'VN-Bold' : 'VN-Regular')
        .fontSize(options?.bold ? 11.5 : 10.5)
        .fillColor(options?.color ?? '#0f172a')
        .text(label, 48, y, { width: 320 });
      doc
        .font(options?.bold ? 'VN-Bold' : 'VN-Regular')
        .fontSize(options?.bold ? 11.5 : 10.5)
        .fillColor(options?.color ?? '#0f172a')
        .text(value, 370, y, { width: 177, align: 'right' });
      doc.moveDown(0.45);
    };

    doc.font('VN-Bold').fontSize(11).fillColor('#0066cc').text('1. CHI TIẾT THU NHẬP (GROSS)');
    doc.moveDown(0.4);
    if (typeof input.baseSalaryVnd === 'number') {
      writeRow('Lương cơ bản hợp đồng', fmtVnd(input.baseSalaryVnd));
    }
    if (typeof input.overtimePayVnd === 'number' && input.overtimePayVnd > 0) {
      writeRow('Lương tăng ca (OT)', fmtVnd(input.overtimePayVnd));
    }
    if (typeof input.taxableAllowanceVnd === 'number') {
      writeRow('Phụ cấp chịu thuế', fmtVnd(input.taxableAllowanceVnd));
    }
    if (typeof input.nonTaxableAllowanceVnd === 'number') {
      writeRow('Phụ cấp miễn thuế (Ăn trưa / Đi lại)', fmtVnd(input.nonTaxableAllowanceVnd));
    }
    if (typeof input.taxableAdjustmentVnd === 'number' && input.taxableAdjustmentVnd > 0) {
      writeRow('Thưởng KPI / Khoản cộng chịu thuế', `+${fmtVnd(input.taxableAdjustmentVnd)}`);
    }
    if (typeof input.nonTaxableAdjustmentVnd === 'number' && input.nonTaxableAdjustmentVnd > 0) {
      writeRow('Khoản cộng miễn thuế', `+${fmtVnd(input.nonTaxableAdjustmentVnd)}`);
    }
    writeRow('Tổng thu nhập (Gross)', fmtVnd(input.grossIncomeVnd), { bold: true });
    doc.moveDown(0.6);

    doc.font('VN-Bold').fontSize(11).fillColor('#0066cc').text('2. KHẤU TRỪ BẢO HIỂM & THUẾ TNCN (CHUẨN VN)');
    doc.moveDown(0.4);
    if (typeof input.employeeBhxhVnd === 'number') {
      writeRow('BHXH người lao động (8%)', `-${fmtVnd(input.employeeBhxhVnd)}`, { color: '#be123c' });
      writeRow('BHYT người lao động (1,5%)', `-${fmtVnd(input.employeeBhytVnd ?? 0)}`, { color: '#be123c' });
      writeRow('BHTN người lao động (1%)', `-${fmtVnd(input.employeeBhtnVnd ?? 0)}`, { color: '#be123c' });
    } else {
      writeRow('Tổng Bảo hiểm bắt buộc (BHXH/BHYT/BHTN)', `-${fmtVnd(input.employeeInsuranceVnd)}`, {
        color: '#be123c',
      });
    }
    if (typeof input.taxableIncomeVnd === 'number') {
      writeRow('Thu nhập tính thuế TNCN', fmtVnd(input.taxableIncomeVnd));
    }
    writeRow('Thuế TNCN lũy tiến 7 bậc', `-${fmtVnd(input.pitVnd)}`, { color: '#be123c' });
    if (typeof input.deductionAdjustmentVnd === 'number' && input.deductionAdjustmentVnd > 0) {
      writeRow('Khấu trừ tạm ứng lương / khoản khác', `-${fmtVnd(input.deductionAdjustmentVnd)}`, {
        color: '#be123c',
      });
    }
    doc.moveDown(0.6);

    // Highlight Net Pay box
    const boxY = doc.y;
    doc.roundedRect(48, boxY, 499, 44, 6).fillColor('#eff6ff').fill();
    doc
      .font('VN-Bold')
      .fontSize(13)
      .fillColor('#0066cc')
      .text('THỰC LĨNH (NET PAY)', 62, boxY + 13, { width: 250 });
    doc
      .font('VN-Bold')
      .fontSize(14)
      .fillColor('#0066cc')
      .text(fmtVnd(input.netPayVnd), 312, boxY + 12, { width: 221, align: 'right' });

    doc.y = boxY + 62;
    doc
      .font('VN-Regular')
      .fontSize(8.5)
      .fillColor('#64748b')
      .text(
        'Tệp PDF này được mã hóa mật khẩu, nhúng font Unicode tiếng Việt (BeVietnamPro) và khóa quyền sao chép/chỉnh sửa bởi hệ thống QHRM Enterprise.',
        48,
        doc.y,
        { width: 499 },
      );

    doc.end();
  });
}
