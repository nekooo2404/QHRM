import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { BankUncTemplate } from '@qhrm/shared';
import type { AccountingJournalSummary } from '../domain/vn-accounting-journal';

export interface PayslipExportRow {
  employeeCode: string;
  employeeName: string;
  nationalId: string;
  jobTitle: string;
  departmentName: string;
  bankName: string;
  bankAccountNumber: string;
  bankBranch: string;
  baseSalaryVnd: number;
  insuranceSalaryVnd: number;
  grossIncomeVnd: number;
  nonTaxableAllowanceVnd: number;
  employeeBhxhVnd: number;
  employeeBhytVnd: number;
  employeeBhtnVnd: number;
  employerInsuranceVnd: number;
  taxableIncomeVnd: number;
  dependentsCount: number;
  pitVnd: number;
  netPayVnd: number;
}

export interface PayrollExportMeta {
  legalEntityName: string;
  legalEntityTaxCode: string;
  periodMonth: number;
  periodYear: number;
}

/**
 * Generates authentic Vietnam Enterprise Excel (.xlsx) statutory & banking deliverables:
 * 1. Bank Transfer UNC templates (VCB / TCB / BIDV)
 * 2. Social Insurance Form D02-LT (BHXH/BHYT/BHTN)
 * 3. Monthly PIT Declaration Form 05/KK-TNCN
 */
/**
 * Neutralize CSV / Excel formula injection (cells starting with =, +, -, @, tab, CR)
 * on user-editable text fields before writing to `.xlsx`.
 */
export function sanitizeExcelText(value: string | null | undefined): string {
  const s = String(value ?? '');
  if (!s) return '';
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

@Injectable()
export class VietnamExcelReportsService {
  async buildBankUncWorkbook(
    bank: BankUncTemplate,
    meta: PayrollExportMeta,
    rows: PayslipExportRow[],
  ): Promise<Buffer> {
    // STRICT PRODUCTION SAFETY: Never fabricate fake bank account numbers!
    const missingBankAccounts = rows
      .filter((r) => !r.bankAccountNumber || r.bankAccountNumber.trim().length < 6)
      .map((r) => `${r.employeeCode} (${r.employeeName})`);

    if (missingBankAccounts.length > 0) {
      throw new BadRequestException(
        `Không thể xuất file UNC ${bank}: ${missingBankAccounts.length} nhân sự chưa cập nhật Số tài khoản ngân hàng hợp lệ: ${missingBankAccounts.join(', ')}.`,
      );
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'QHRM Enterprise Payroll';
    wb.created = new Date();
    const mm = String(meta.periodMonth).padStart(2, '0');
    const ws = wb.addWorksheet(`UNC_${bank}_${meta.periodYear}${mm}`);

    ws.addRow([`BẢNG KÊ CHUYỂN KHOẢN LƯƠNG (${bank}) — ${meta.legalEntityName}`]);
    ws.addRow([`MST: ${meta.legalEntityTaxCode}`, `Kỳ lương: ${mm}/${meta.periodYear}`, `Số lượng: ${rows.length} nhân sự`]);
    ws.addRow([]);

    const headersByBank: Record<BankUncTemplate, string[]> = {
      VCB: [
        'STT',
        'Số tài khoản thụ hưởng',
        'Tên người thụ hưởng',
        'Số tiền (VND)',
        'Ngân hàng thụ hưởng',
        'Chi nhánh',
        'Nội dung thanh toán',
      ],
      TCB: [
        'STT',
        'Tài khoản nhận (TCB/Napas)',
        'Họ tên chủ tài khoản',
        'Mã ngân hàng',
        'Số tiền chuyển (VND)',
        'Diễn giải giao dịch',
      ],
      BIDV: [
        'STT',
        'Mã nhân viên',
        'Tên người nhận',
        'Số TK người nhận',
        'Ngân hàng & Chi nhánh',
        'Số tiền (VND)',
        'Nội dung UNC',
      ],
    };

    const headerRow = ws.addRow(headersByBank[bank]);
    headerRow.font = { bold: true };

    let totalNet = 0;
    rows.forEach((r, idx) => {
      totalNet += r.netPayVnd;
      const acct = sanitizeExcelText(r.bankAccountNumber.trim());
      const empName = sanitizeExcelText(r.employeeName.toUpperCase());
      const empCode = sanitizeExcelText(r.employeeCode);
      const bankName = sanitizeExcelText(r.bankName || bank);
      const bankBranch = sanitizeExcelText(r.bankBranch);
      const memo = sanitizeExcelText(`THANH TOAN LUONG T${mm}/${meta.periodYear} ${r.employeeCode}`);
      if (bank === 'VCB') {
        ws.addRow([idx + 1, acct, empName, r.netPayVnd, bankName, bankBranch, memo]);
      } else if (bank === 'TCB') {
        ws.addRow([idx + 1, acct, empName, bankName, r.netPayVnd, memo]);
      } else {
        ws.addRow([idx + 1, empCode, empName, acct, `${bankName} - ${bankBranch}`, r.netPayVnd, memo]);
      }
    });

    ws.addRow([]);
    const totalRow = ws.addRow(['', 'TỔNG CỘNG THỰC CHI', '', totalNet]);
    totalRow.font = { bold: true };
    ws.columns.forEach((col) => {
      col.width = 24;
    });

    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out);
  }

  async buildBhxhD02LtWorkbook(meta: PayrollExportMeta, rows: PayslipExportRow[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'QHRM Enterprise Payroll';
    const mm = String(meta.periodMonth).padStart(2, '0');
    const ws = wb.addWorksheet(`D02-LT_${mm}_${meta.periodYear}`);

    ws.addRow(['MẪU D02-LT — DANH SÁCH LAO ĐỘNG THAM GIA BHXH, BHYT, BHTN']);
    ws.addRow([`Đơn vị: ${meta.legalEntityName}`, `MST: ${meta.legalEntityTaxCode}`, `Kỳ báo cáo: Tháng ${mm}/${meta.periodYear}`]);
    ws.addRow([]);

    const header = ws.addRow([
      'STT',
      'Mã NV',
      'Họ và tên',
      'Số CCCD / Mã BHXH',
      'Chức danh / Bộ phận',
      'Tiền lương đóng BH (VND)',
      'BHXH NLĐ (8%)',
      'BHYT NLĐ (1.5%)',
      'BHTN NLĐ (1%)',
      'BH Doanh nghiệp đóng (21.5%+KPCĐ)',
      'Tổng cộng nộp BH (VND)',
    ]);
    header.font = { bold: true };

    rows.forEach((r, idx) => {
      const empTotal = r.employeeBhxhVnd + r.employeeBhytVnd + r.employeeBhtnVnd;
      ws.addRow([
        idx + 1,
        sanitizeExcelText(r.employeeCode),
        sanitizeExcelText(r.employeeName),
        sanitizeExcelText(r.nationalId),
        sanitizeExcelText(`${r.jobTitle} (${r.departmentName})`),
        r.insuranceSalaryVnd,
        r.employeeBhxhVnd,
        r.employeeBhytVnd,
        r.employeeBhtnVnd,
        r.employerInsuranceVnd,
        empTotal + r.employerInsuranceVnd,
      ]);
    });

    ws.columns.forEach((col) => {
      col.width = 22;
    });

    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out);
  }

  async buildPit05KkWorkbook(meta: PayrollExportMeta, rows: PayslipExportRow[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'QHRM Enterprise Payroll';
    const mm = String(meta.periodMonth).padStart(2, '0');
    const ws = wb.addWorksheet(`05-KK-TNCN_${mm}_${meta.periodYear}`);

    ws.addRow(['MẪU 05/KK-TNCN — TỜ KHAI KHẤU TRỪ THUẾ THU NHẬP CÁ NHÂN']);
    ws.addRow([`Tổ chức trả thu nhập: ${meta.legalEntityName}`, `MST: ${meta.legalEntityTaxCode}`, `Kỳ tính thuế: ${mm}/${meta.periodYear}`]);
    ws.addRow([]);

    const header = ws.addRow([
      'STT',
      'Mã NV',
      'Họ và tên',
      'Số CCCD / MST',
      'Số người phụ thuộc',
      'Tổng thu nhập chịu thuế (VND)',
      'BH bắt buộc giảm trừ (VND)',
      'Thu nhập tính thuế (VND)',
      'Thuế TNCN đã khấu trừ (VND)',
    ]);
    header.font = { bold: true };

    let sumPit = 0;
    rows.forEach((r, idx) => {
      sumPit += r.pitVnd;
      const empIns = r.employeeBhxhVnd + r.employeeBhytVnd + r.employeeBhtnVnd;
      const assessable = Math.max(
        0,
        r.grossIncomeVnd -
          r.nonTaxableAllowanceVnd -
          ((r as { nonTaxableAdjustmentVnd?: number }).nonTaxableAdjustmentVnd ?? 0) -
          ((r as { taxExemptOvertimePremiumVnd?: number }).taxExemptOvertimePremiumVnd ?? 0),
      );
      ws.addRow([
        idx + 1,
        sanitizeExcelText(r.employeeCode),
        sanitizeExcelText(r.employeeName),
        sanitizeExcelText(r.nationalId),
        r.dependentsCount,
        assessable,
        empIns,
        r.taxableIncomeVnd,
        r.pitVnd,
      ]);
    });

    ws.addRow([]);
    const totalRow = ws.addRow(['', 'TỔNG THUẾ TNCN PHẢI NỘP NGÂN SÁCH', '', '', '', '', '', '', sumPit]);
    totalRow.font = { bold: true };

    ws.columns.forEach((col) => {
      col.width = 24;
    });

    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out);
  }

  async buildAccountingJournalWorkbook(
    meta: PayrollExportMeta,
    journal: AccountingJournalSummary,
  ): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'QHRM Enterprise Accounting';
    wb.created = new Date();
    const mm = String(meta.periodMonth).padStart(2, '0');
    const ws = wb.addWorksheet(`ButToan_${journal.standard}_${meta.periodYear}${mm}`);

    ws.addRow([`CHỨNG TỪ HẠCH TOÁN TIỀN LƯƠNG (${journal.standard}) — ${meta.legalEntityName}`]);
    ws.addRow([
      `Chế độ kế toán: ${journal.standardTitle}`,
      `MST: ${meta.legalEntityTaxCode}`,
      `Kỳ lương: ${mm}/${meta.periodYear}`,
    ]);
    ws.addRow([]);

    const header = ws.addRow([
      'STT',
      'Ngày hạch toán',
      'Số chứng từ',
      'Diễn giải bút toán',
      'TK Nợ',
      'TK Có',
      'Số tiền (VND)',
    ]);
    header.font = { bold: true };

    for (const line of journal.lines) {
      ws.addRow([
        line.lineNo,
        line.voucherDate,
        line.voucherNo,
        line.description,
        line.debitAccount,
        line.creditAccount,
        line.amountVnd,
      ]);
    }

    ws.addRow([]);
    const totalRow = ws.addRow([
      '',
      '',
      '',
      `TỔNG CỘNG PHÁT SINH NỢ / CÓ (${journal.balanced ? 'CÂN ĐỐI' : 'LỆCH'})`,
      '',
      '',
      journal.totalDebitVnd,
    ]);
    totalRow.font = { bold: true };

    ws.columns.forEach((col, i) => {
      col.width = i === 3 ? 52 : 20;
    });

    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out);
  }
}
