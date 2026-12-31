/**
 * Vietnam Public Holidays (Solar + Lunar + Compensatory Weekend Rules, BLLĐ 2019 Art. 111 & 112)
 * and Night / Rotating Shift Evaluator (BLLĐ 2019 Art. 98 & 106: 22:00–06:00 +30% premium).
 */

export interface VnPublicHoliday {
  date: string; // YYYY-MM-DD
  name: string;
  type: 'SOLAR' | 'LUNAR' | 'COMPENSATORY';
}

// Official Vietnam Lunar Holidays (Tết Nguyên Đán 5 days + Giỗ Tổ Hùng Vương 10/3 ÂL) for 2025–2028
const LUNAR_HOLIDAYS_BY_YEAR: Record<number, VnPublicHoliday[]> = {
  2025: [
    { date: '2025-01-28', name: 'Tết Nguyên Đán (29 Tết)', type: 'LUNAR' },
    { date: '2025-01-29', name: 'Tết Nguyên Đán (Mùng 1)', type: 'LUNAR' },
    { date: '2025-01-30', name: 'Tết Nguyên Đán (Mùng 2)', type: 'LUNAR' },
    { date: '2025-01-31', name: 'Tết Nguyên Đán (Mùng 3)', type: 'LUNAR' },
    { date: '2025-02-01', name: 'Tết Nguyên Đán (Mùng 4)', type: 'LUNAR' },
    { date: '2025-04-07', name: 'Giỗ Tổ Hùng Vương (10/3 Âm lịch)', type: 'LUNAR' },
  ],
  2026: [
    { date: '2026-02-16', name: 'Tết Nguyên Đán (29 Tết)', type: 'LUNAR' },
    { date: '2026-02-17', name: 'Tết Nguyên Đán (Mùng 1)', type: 'LUNAR' },
    { date: '2026-02-18', name: 'Tết Nguyên Đán (Mùng 2)', type: 'LUNAR' },
    { date: '2026-02-19', name: 'Tết Nguyên Đán (Mùng 3)', type: 'LUNAR' },
    { date: '2026-02-20', name: 'Tết Nguyên Đán (Mùng 4)', type: 'LUNAR' },
    { date: '2026-04-26', name: 'Giỗ Tổ Hùng Vương (10/3 Âm lịch)', type: 'LUNAR' },
  ],
  2027: [
    { date: '2027-02-05', name: 'Tết Nguyên Đán (29 Tết)', type: 'LUNAR' },
    { date: '2027-02-06', name: 'Tết Nguyên Đán (Mùng 1)', type: 'LUNAR' },
    { date: '2027-02-07', name: 'Tết Nguyên Đán (Mùng 2)', type: 'LUNAR' },
    { date: '2027-02-08', name: 'Tết Nguyên Đán (Mùng 3)', type: 'LUNAR' },
    { date: '2027-02-09', name: 'Tết Nguyên Đán (Mùng 4)', type: 'LUNAR' },
    { date: '2027-04-16', name: 'Giỗ Tổ Hùng Vương (10/3 Âm lịch)', type: 'LUNAR' },
  ],
  2028: [
    { date: '2028-01-25', name: 'Tết Nguyên Đán (29 Tết)', type: 'LUNAR' },
    { date: '2028-01-26', name: 'Tết Nguyên Đán (Mùng 1)', type: 'LUNAR' },
    { date: '2028-01-27', name: 'Tết Nguyên Đán (Mùng 2)', type: 'LUNAR' },
    { date: '2028-01-28', name: 'Tết Nguyên Đán (Mùng 3)', type: 'LUNAR' },
    { date: '2028-01-29', name: 'Tết Nguyên Đán (Mùng 4)', type: 'LUNAR' },
    { date: '2028-04-04', name: 'Giỗ Tổ Hùng Vương (10/3 Âm lịch)', type: 'LUNAR' },
  ],
};

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getUtcDayOfWeek(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sun, 6 = Sat
}

export function getVietnamPublicHolidays(year: number): VnPublicHoliday[] {
  const solar: VnPublicHoliday[] = [
    { date: `${year}-01-01`, name: 'Tết Dương lịch', type: 'SOLAR' },
    { date: `${year}-04-30`, name: 'Ngày Giải phóng miền Nam 30/4', type: 'SOLAR' },
    { date: `${year}-05-01`, name: 'Ngày Quốc tế Lao động 1/5', type: 'SOLAR' },
    { date: `${year}-09-02`, name: 'Ngày Quốc Khánh 2/9', type: 'SOLAR' },
    { date: `${year}-09-03`, name: 'Nghỉ liền kề Quốc Khánh', type: 'SOLAR' },
  ];
  const lunar = LUNAR_HOLIDAYS_BY_YEAR[year] ?? [];
  const base = [...solar, ...lunar];
  const occupied = new Set(base.map((h) => h.date));
  const compensatory: VnPublicHoliday[] = [];

  // Art. 111(3) Vietnam Labor Code 2019: if a statutory holiday falls on weekly rest (Sat/Sun),
  // employee gets the next non-holiday weekday off as compensatory leave.
  for (const h of base) {
    const dow = getUtcDayOfWeek(h.date);
    if (dow === 0 || dow === 6) {
      let candidate = addDaysIso(h.date, 1);
      while (occupied.has(candidate) || getUtcDayOfWeek(candidate) === 0 || getUtcDayOfWeek(candidate) === 6) {
        candidate = addDaysIso(candidate, 1);
      }
      occupied.add(candidate);
      compensatory.push({
        date: candidate,
        name: `Nghỉ bù ${h.name}`,
        type: 'COMPENSATORY',
      });
    }
  }

  return [...base, ...compensatory].sort((a, b) => a.date.localeCompare(b.date));
}

export function classifyWorkDateType(
  isoDate: string,
  customHolidays?: VnPublicHoliday[],
): 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY' {
  const year = Number(isoDate.slice(0, 4));
  const holidays = customHolidays ?? getVietnamPublicHolidays(year);
  if (holidays.some((h) => h.date === isoDate)) {
    return 'HOLIDAY';
  }
  const dow = getUtcDayOfWeek(isoDate);
  if (dow === 0 || dow === 6) {
    return 'WEEKEND';
  }
  return 'WEEKDAY';
}

export interface NightOrRotatingShiftConfig {
  code: string;
  startTime: string; // HH:mm, e.g. "22:00"
  endTime: string; // HH:mm, e.g. "06:00" (crosses midnight if <= startTime)
  breakMinutes: number;
  graceMinutes: number;
  standardHours: number;
  isNightShift?: boolean;
}

export interface NightShiftEvaluation {
  workedHours: number;
  nightHours: number; // Hours overlapping 22:00–06:00 (BLLĐ Art. 106)
  lateMinutes: number;
  earlyLeaveMinutes: number;
  status: 'PRESENT' | 'LATE' | 'MISSING_CHECKOUT' | 'ABSENT';
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function overlapMinutes(startA: number, endA: number, startB: number, endB: number): number {
  return Math.max(0, Math.min(endA, endB) - Math.max(startA, startB));
}

/**
 * Evaluates both standard day shifts and overnight / rotating shifts (e.g. 22:00 -> 06:00),
 * accurately measuring Vietnam statutory night-work hours (22:00–06:00) for +30% premium.
 */
export function evaluateNightOrRotatingShift(input: {
  shift: NightOrRotatingShiftConfig;
  checkInTime: string | null;
  checkOutTime: string | null;
}): NightShiftEvaluation {
  const { shift, checkInTime, checkOutTime } = input;
  if (!checkInTime) {
    return { workedHours: 0, nightHours: 0, lateMinutes: 0, earlyLeaveMinutes: 0, status: 'ABSENT' };
  }

  const shiftStart = toMinutes(shift.startTime);
  const rawShiftEnd = toMinutes(shift.endTime);
  const crossesMidnight = rawShiftEnd <= shiftStart;
  const shiftEnd = crossesMidnight ? rawShiftEnd + 1440 : rawShiftEnd;

  let actualIn = toMinutes(checkInTime);
  // If overnight shift starts at 22:00 and employee punches in after midnight (e.g. 00:10)
  if (crossesMidnight && actualIn < shiftStart - 360) {
    actualIn += 1440;
  }

  const rawLate = Math.max(0, actualIn - shiftStart);
  const lateMinutes = rawLate > shift.graceMinutes ? rawLate : 0;

  if (!checkOutTime) {
    return {
      workedHours: 0,
      nightHours: 0,
      lateMinutes,
      earlyLeaveMinutes: 0,
      status: 'MISSING_CHECKOUT',
    };
  }

  let actualOut = toMinutes(checkOutTime);
  if (actualOut <= actualIn) {
    actualOut += 1440;
  }

  const earlyLeaveMinutes = Math.max(0, shiftEnd - actualOut);
  const workedMinutes = Math.max(0, actualOut - actualIn - shift.breakMinutes);

  // Vietnam statutory night window: 22:00 (1320) -> 06:00 next day (1800), plus 00:00..06:00 (0..360)
  const nightOverlapRaw =
    overlapMinutes(actualIn, actualOut, 0, 360) +
    overlapMinutes(actualIn, actualOut, 1320, 1800);
  const effectiveNightMinutes = Math.max(0, Math.min(workedMinutes, nightOverlapRaw - (crossesMidnight ? shift.breakMinutes : 0)));

  return {
    workedHours: Math.round((workedMinutes / 60) * 100) / 100,
    nightHours: Math.round((effectiveNightMinutes / 60) * 100) / 100,
    lateMinutes,
    earlyLeaveMinutes,
    status: lateMinutes > 0 ? 'LATE' : 'PRESENT',
  };
}
