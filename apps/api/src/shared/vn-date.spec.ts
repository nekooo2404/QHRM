import { describe, expect, it } from 'vitest';
import { getVnDateParts, getVnTodayIso, getVnYearMonth } from './vn-date';
import { sanitizeExcelText } from '../contexts/payroll/infrastructure/vietnam-excel-reports.service';

describe('Wave P2 Hardening: Vietnam Timezone & Excel Formula Injection Guard', () => {
  it('resolves Asia/Ho_Chi_Minh date across UTC midnight boundary (00:30 VN = 17:30 UTC prev day)', () => {
    // 2027-03-01 17:30:00Z === 2027-03-02 00:30:00+07:00 (Vietnam)
    const utcEvening = new Date('2027-03-01T17:30:00.000Z');
    expect(getVnTodayIso(utcEvening)).toBe('2027-03-02');
    expect(getVnYearMonth(utcEvening)).toBe('2027-03');
    expect(getVnDateParts(utcEvening)).toEqual({
      year: 2027,
      month: 3,
      day: 2,
      isoDate: '2027-03-02',
      yearMonth: '2027-03',
    });
  });

  it('neutralizes Excel/CSV formula injection prefixes while preserving normal Vietnamese strings', () => {
    expect(sanitizeExcelText('=CMD|\' /C calc\'!A0')).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeExcelText('+SUM(A1:A10)')).toBe("'+SUM(A1:A10)");
    expect(sanitizeExcelText('-2+3')).toBe("'-2+3");
    expect(sanitizeExcelText('@HYPERLINK("http://evil")')).toBe("'@HYPERLINK(\"http://evil\")");
    expect(sanitizeExcelText('Nguyễn Hoàng Quân')).toBe('Nguyễn Hoàng Quân');
    expect(sanitizeExcelText('079290001234')).toBe('079290001234');
  });
});
