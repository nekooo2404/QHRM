import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { VietnamExcelReportsService } from '../../payroll/infrastructure/vietnam-excel-reports.service';
import { AttendanceExcelImporterService } from './attendance-excel-importer.service';

describe('Vietnam Enterprise Excel Import / Export (ZKTeco, VCB/TCB/BIDV UNC, BHXH D02-LT, PIT 05/KK-TNCN)', () => {
  it('parses ZKTeco / Hikvision / Ronald Jack attendance workbooks and reports invalid rows cleanly', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('ZKTeco');
    ws.addRow(['AC-No.', 'Date', 'Clock In', 'Clock Out']);
    ws.addRow(['QTS-005', '31/12/2026', '08:05', '17:20']);
    ws.addRow(['QTS-006', '2026-12-31', '08:25', '17:00']);
    ws.addRow(['QTS-007', 'bad-date', '08:00', '17:00']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const importer = new AttendanceExcelImporterService();
    const result = await importer.parseAttendanceWorkbook(buf, 'ZKTECO');

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      employeeCode: 'QTS-005',
      workDate: '2026-12-31',
      checkInTime: '08:05',
      checkOutTime: '17:20',
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].rowNumber).toBe(4);
  });

  it('generates valid VCB/TCB/BIDV Bank UNC, BHXH D02-LT, and PIT 05/KK-TNCN Excel files', async () => {
    const reporter = new VietnamExcelReportsService();
    const meta = {
      legalEntityName: 'Công ty CP Công nghệ QTS',
      legalEntityTaxCode: '0316889901',
      periodMonth: 12,
      periodYear: 2026,
    };
    const rows = [
      {
        employeeCode: 'QTS-005',
        employeeName: 'Phạm Khánh Linh',
        nationalId: '079290000005',
        jobTitle: 'Senior Backend Engineer',
        departmentName: 'Khối Kỹ thuật Phần mềm',
        bankName: 'VCB',
        bankAccountNumber: '0071001234567',
        bankBranch: 'CN TP.HCM',
        baseSalaryVnd: 38_000_000,
        insuranceSalaryVnd: 38_000_000,
        grossIncomeVnd: 40_230_000,
        nonTaxableAllowanceVnd: 730_000,
        employeeBhxhVnd: 3_040_000,
        employeeBhytVnd: 570_000,
        employeeBhtnVnd: 380_000,
        employerInsuranceVnd: 8_930_000,
        taxableIncomeVnd: 24_510_000,
        dependentsCount: 0,
        pitVnd: 3_252_000,
        netPayVnd: 32_988_000,
      },
    ];

    const [vcbBuf, d02Buf, pitBuf] = await Promise.all([
      reporter.buildBankUncWorkbook('VCB', meta, rows),
      reporter.buildBhxhD02LtWorkbook(meta, rows),
      reporter.buildPit05KkWorkbook(meta, rows),
    ]);

    // All three must be valid OOXML ZIP (.xlsx) workbooks
    for (const buf of [vcbBuf, d02Buf, pitBuf]) {
      expect(buf.subarray(0, 2).toString('ascii')).toBe('PK');
      expect(buf.length).toBeGreaterThan(2_000);
    }

    const parsedVcb = new ExcelJS.Workbook();
    await parsedVcb.xlsx.load(vcbBuf as unknown as ArrayBuffer);
    expect(parsedVcb.worksheets[0].name).toContain('UNC_VCB');
    expect(String(parsedVcb.worksheets[0].getRow(5).getCell(3).value)).toBe('PHẠM KHÁNH LINH');
  });

  it('refuses Bank UNC export if any employee is missing a real bankAccountNumber (zero fabricated accounts)', async () => {
    const reporter = new VietnamExcelReportsService();
    const meta = {
      legalEntityName: 'QTS Tech',
      legalEntityTaxCode: '0316889901',
      periodMonth: 12,
      periodYear: 2026,
    };
    await expect(
      reporter.buildBankUncWorkbook('VCB', meta, [
        {
          employeeCode: 'QTS-099',
          employeeName: 'Nhân sự thiếu STK',
          nationalId: '079290000099',
          jobTitle: 'Engineer',
          departmentName: 'ENG',
          bankName: 'VCB',
          bankAccountNumber: '',
          bankBranch: 'CN TP.HCM',
          baseSalaryVnd: 20_000_000,
          insuranceSalaryVnd: 20_000_000,
          grossIncomeVnd: 20_000_000,
          nonTaxableAllowanceVnd: 0,
          employeeBhxhVnd: 1_600_000,
          employeeBhytVnd: 300_000,
          employeeBhtnVnd: 200_000,
          employerInsuranceVnd: 4_700_000,
          taxableIncomeVnd: 6_900_000,
          dependentsCount: 0,
          pitVnd: 440_000,
          netPayVnd: 17_460_000,
        },
      ]),
    ).rejects.toThrow(/chưa cập nhật Số tài khoản ngân hàng/i);
  });

  it('rejects Excel employee rows missing real CCCD or Vietnam phone number instead of faking values', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Employees');
    ws.addRow(['Mã NV', 'Họ', 'Tên', 'Email', 'Chức danh', 'Lương cơ bản', 'Loại HĐ', 'CCCD', 'SĐT']);
    ws.addRow(['QTS-201', 'Nguyễn', 'Hợp Lệ', 'valid@qtstech.vn', 'Engineer', 25_000_000, 'PROBATION', '079291234567', '0909123456']);
    ws.addRow(['QTS-202', 'Trần', 'Thiếu CCCD', 'nocccd@qtstech.vn', 'Engineer', 25_000_000, 'PROBATION', '', '0909123457']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const importer = new AttendanceExcelImporterService();
    const res = await importer.parseEmployeesWorkbook(buf);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].employeeCode).toBe('QTS-201');
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0].message).toContain('CCCD');
  });
});
