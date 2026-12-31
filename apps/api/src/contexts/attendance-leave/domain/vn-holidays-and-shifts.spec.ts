import { describe, it, expect } from 'vitest';
import {
  classifyWorkDateType,
  evaluateNightOrRotatingShift,
  getVietnamPublicHolidays,
} from './vn-holidays-and-shifts';

describe('Vietnam Public Holidays (Solar + Lunar) & Night / Rotating Shifts', () => {
  it('returns statutory Solar + Lunar Tet & Hung Kings holidays with weekend compensatory days', () => {
    const holidays2026 = getVietnamPublicHolidays(2026);
    const dates = holidays2026.map((h) => h.date);

    // Solar + Lunar Tet 2026 + Hung Kings (2026-04-26 is Sunday -> Monday 2026-04-27 compensatory!)
    expect(dates).toContain('2026-01-01');
    expect(dates).toContain('2026-02-17'); // Mùng 1 Tết Bính Ngọ
    expect(dates).toContain('2026-04-26'); // Giỗ Tổ Hùng Vương (Sunday)
    expect(dates).toContain('2026-04-27'); // Compensatory Monday
    expect(dates).toContain('2026-04-30');
    expect(dates).toContain('2026-05-01');
    expect(dates).toContain('2026-09-02');

    expect(classifyWorkDateType('2026-04-27')).toBe('HOLIDAY');
    expect(classifyWorkDateType('2026-05-02')).toBe('WEEKEND'); // Saturday
    expect(classifyWorkDateType('2026-05-04')).toBe('WEEKDAY'); // Monday
  });

  it('evaluates overnight rotating night shift (22:00–06:00) and measures statutory night hours', () => {
    const nightShift = {
      code: 'CA_DEM',
      startTime: '22:00',
      endTime: '06:00',
      breakMinutes: 30,
      graceMinutes: 10,
      standardHours: 7.5,
      isNightShift: true,
    };

    const onTimeNight = evaluateNightOrRotatingShift({
      shift: nightShift,
      checkInTime: '22:05',
      checkOutTime: '06:05',
    });
    expect(onTimeNight.status).toBe('PRESENT');
    expect(onTimeNight.lateMinutes).toBe(0);
    expect(onTimeNight.workedHours).toBe(7.5);
    expect(onTimeNight.nightHours).toBe(7.42); // 22:05..06:00 = 475m - 30m break = 445m = 7.42h

    const lateNight = evaluateNightOrRotatingShift({
      shift: nightShift,
      checkInTime: '22:25',
      checkOutTime: '05:45',
    });
    expect(lateNight.status).toBe('LATE');
    expect(lateNight.lateMinutes).toBe(25);
    expect(lateNight.earlyLeaveMinutes).toBe(15);
  });
});
