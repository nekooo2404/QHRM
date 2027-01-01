import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { ContractType } from '@qhrm/shared';

export interface ParsedAttendanceImportRow {
  rowNumber: number;
  employeeCode: string;
  workDate: string; // YYYY-MM-DD
  checkInTime: string | null;
  checkOutTime: string | null;
}

export interface AttendanceExcelImportResult {
  vendor: string;
  rows: ParsedAttendanceImportRow[];
  errors: Array<{ rowNumber: number; message: string }>;
}

export interface ParsedEmployeeImportRow {
  rowNumber: number;
  employeeCode: string;
  lastName: string;
  firstName: string;
  email: string;
  jobTitle: string;
  baseSalaryVnd: number;
  contractType: ContractType;
  nationalId: string;
  phone: string;
  dependentsCount: number;
  bankName: string;
  bankAccountNumber: string;
}

export interface EmployeeExcelImportResult {
  rows: ParsedEmployeeImportRow[];
  errors: Array<{ rowNumber: number; message: string }>;
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function normalizeDateCell(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const str = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const vnMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(str);
  if (vnMatch) {
    const [, dd, mm, yyyy] = vnMatch;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return null;
}

function normalizeTimeCell(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${String(value.getUTCHours()).padStart(2, '0')}:${String(value.getUTCMinutes()).padStart(2, '0')}`;
  }
  const str = String(value).trim();
  const match = /^(\d{1,2}):(\d{2})/.exec(str);
  if (match) {
    return `${match[1].padStart(2, '0')}:${match[2]}`;
  }
  return null;
}

/**
 * Parses Excel (.xlsx) imports for:
 * 1. Biometric Attendance Machines: ZKTeco, Hikvision, Ronald Jack, and Generic HR sheets
 * 2. Bulk Employee Onboarding spreadsheets
 */
@Injectable()
export class AttendanceExcelImporterService {
  async parseAttendanceWorkbook(
    buffer: Buffer,
    vendor: 'ZKTECO' | 'HIKVISION' | 'RONALD_JACK' | 'GENERIC' = 'GENERIC',
  ): Promise<AttendanceExcelImportResult> {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      return { vendor, rows: [], errors: [{ rowNumber: 1, message: 'Workbook không có worksheet nào.' }] };
    }

    const headerMap = new Map<string, number>();
    const firstRow = ws.getRow(1);
    firstRow.eachCell((cell, colNumber) => {
      headerMap.set(normalizeHeader(cell.value), colNumber);
    });

    const findCol = (aliases: string[], fallbackCol: number): number => {
      for (const alias of aliases) {
        const hit = headerMap.get(alias);
        if (hit) return hit;
      }
      return fallbackCol;
    };

    const codeCol = findCol(['manv', 'employeecode', 'employeeid', 'acno', 'personid', 'ma'], 1);
    const dateCol = findCol(['ngay', 'workdate', 'date', 'ngaychamcong'], 2);
    const inCol = findCol(['giovao', 'checkin', 'clockin', 'vao', 'firstpunch'], 3);
    const outCol = findCol(['giora', 'checkout', 'clockout', 'ra', 'lastpunch'], 4);

    const rows: ParsedAttendanceImportRow[] = [];
    const errors: Array<{ rowNumber: number; message: string }> = [];

    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const employeeCode = String(row.getCell(codeCol).value ?? '').trim().toUpperCase();
      const workDate = normalizeDateCell(row.getCell(dateCol).value);
      const checkInTime = normalizeTimeCell(row.getCell(inCol).value);
      const checkOutTime = normalizeTimeCell(row.getCell(outCol).value);

      if (!employeeCode && !workDate) return; // skip blank row
      if (!employeeCode) {
        errors.push({ rowNumber, message: 'Thiếu mã nhân viên.' });
        return;
      }
      if (!workDate) {
        errors.push({ rowNumber, message: `Ngày chấm công không hợp lệ cho ${employeeCode}.` });
        return;
      }

      rows.push({ rowNumber, employeeCode, workDate, checkInTime, checkOutTime });
    });

    return { vendor, rows, errors };
  }

  async parseEmployeesWorkbook(buffer: Buffer): Promise<EmployeeExcelImportResult> {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      return { rows: [], errors: [{ rowNumber: 1, message: 'Workbook không có worksheet nào.' }] };
    }

    const headerMap = new Map<string, number>();
    ws.getRow(1).eachCell((cell, colNumber) => {
      headerMap.set(normalizeHeader(cell.value), colNumber);
    });

    const col = (aliases: string[], fallback: number): number => {
      for (const a of aliases) {
        const hit = headerMap.get(a);
        if (hit) return hit;
      }
      return fallback;
    };

    const rows: ParsedEmployeeImportRow[] = [];
    const errors: Array<{ rowNumber: number; message: string }> = [];

    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const employeeCode = String(row.getCell(col(['manv', 'employeecode'], 1)).value ?? '').trim().toUpperCase();
      const lastName = String(row.getCell(col(['ho', 'lastname', 'hovadem'], 2)).value ?? '').trim();
      const firstName = String(row.getCell(col(['ten', 'firstname'], 3)).value ?? '').trim();
      const email = String(row.getCell(col(['email'], 4)).value ?? '').trim().toLowerCase();
      const jobTitle = String(row.getCell(col(['chucdanh', 'jobtitle'], 5)).value ?? '').trim();
      const baseSalaryVnd = Number(row.getCell(col(['luongcoban', 'basesalaryvnd', 'luong'], 6)).value ?? 0);
      const rawContract = String(row.getCell(col(['loaihd', 'contracttype'], 7)).value ?? 'PROBATION').trim().toUpperCase();
      const nationalId = String(row.getCell(col(['cccd', 'nationalid'], 8)).value ?? '').trim();
      const phone = String(row.getCell(col(['sdt', 'phone', 'sodienthoai'], 9)).value ?? '').trim();
      const dependentsCount = Number(row.getCell(col(['nguoiphuthuoc', 'dependentscount'], 10)).value ?? 0);
      const bankName = String(row.getCell(col(['nganhang', 'bankname'], 11)).value ?? 'VCB').trim().toUpperCase();
      const bankAccountNumber = String(row.getCell(col(['sotaikhoan', 'bankaccountnumber'], 12)).value ?? '').trim();

      if (!employeeCode && !email) return;
      if (!employeeCode || !firstName || !lastName || !email.includes('@')) {
        errors.push({ rowNumber, message: `Dòng ${rowNumber}: Thiếu mã NV, họ tên hoặc email hợp lệ.` });
        return;
      }
      if (!/^\d{9,12}$/.test(nationalId)) {
        errors.push({ rowNumber, message: `Dòng ${rowNumber} (${employeeCode}): Thiếu hoặc sai định dạng CCCD/CMND (9–12 chữ số).` });
        return;
      }
      if (!/^0\d{9,10}$/.test(phone)) {
        errors.push({ rowNumber, message: `Dòng ${rowNumber} (${employeeCode}): Thiếu hoặc sai định dạng SĐT Việt Nam (10–11 chữ số bắt đầu bằng 0).` });
        return;
      }
      if (!Number.isFinite(baseSalaryVnd) || baseSalaryVnd < 1_000_000) {
        errors.push({ rowNumber, message: `Dòng ${rowNumber} (${employeeCode}): Lương cơ bản phải >= 1.000.000 VND.` });
        return;
      }

      const validTypes: ContractType[] = ['PROBATION', 'FIXED_TERM_12M', 'FIXED_TERM_36M', 'INDEFINITE'];
      const contractType: ContractType = validTypes.includes(rawContract as ContractType)
        ? (rawContract as ContractType)
        : 'PROBATION';

      rows.push({
        rowNumber,
        employeeCode,
        lastName,
        firstName,
        email,
        jobTitle: jobTitle || 'Nhân viên',
        baseSalaryVnd: Math.round(baseSalaryVnd),
        contractType,
        nationalId,
        phone,
        dependentsCount: Number.isFinite(dependentsCount) ? Math.max(0, Math.floor(dependentsCount)) : 0,
        bankName: bankName || 'VCB',
        bankAccountNumber,
      });
    });

    return { rows, errors };
  }
}
