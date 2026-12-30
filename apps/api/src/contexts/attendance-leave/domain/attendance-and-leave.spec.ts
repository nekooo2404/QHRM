import { describe, it, expect } from 'vitest';
import {
  evaluateDailyAttendance,
  calculateVietnamAnnualLeaveEntitlement,
  resolveApprovalChain,
} from './attendance-and-leave';

describe('Attendance & Leave — Shift Evaluation, VN Leave Accrual & Approval Chain', () => {
  const standardShift = {
    startTime: '08:00',
    endTime: '17:00',
    breakMinutes: 60,
    graceMinutes: 15,
    standardHours: 8,
  };

  it('treats check-in within grace window as on-time and flags late arrivals past grace window', () => {
    const onTime = evaluateDailyAttendance({
      shift: standardShift,
      checkInTime: '08:12',
      checkOutTime: '17:12',
    });
    expect(onTime.lateMinutes).toBe(0);
    expect(onTime.earlyLeaveMinutes).toBe(0);
    expect(onTime.workedHours).toBe(8);
    expect(onTime.status).toBe('PRESENT');

    const late = evaluateDailyAttendance({
      shift: standardShift,
      checkInTime: '08:25',
      checkOutTime: '16:45',
    });
    expect(late.lateMinutes).toBe(25);
    expect(late.earlyLeaveMinutes).toBe(15);
    expect(late.workedHours).toBe(7.33);
    expect(late.status).toBe('LATE');
  });

  it('flags missing check-out as anomaly for Monthly Attendance Close brief', () => {
    const missing = evaluateDailyAttendance({
      shift: standardShift,
      checkInTime: '08:05',
      checkOutTime: null,
    });
    expect(missing.status).toBe('MISSING_CHECKOUT');
    expect(missing.workedHours).toBe(0);
  });

  it('accrues 12 VN annual leave days/year plus 1 seniority day per 5 full years', () => {
    // Hired 2021-01-01, evaluated for 2026 -> 5 full years -> 12 + 1 = 13 days
    expect(
      calculateVietnamAnnualLeaveEntitlement({
        hireDate: '2021-01-01',
        year: 2026,
        monthsWorkedInYear: 12,
      }),
    ).toEqual({
      baseDays: 12,
      seniorityDays: 1,
      totalDays: 13,
    });

    // Hired mid-year (7 months worked in 2026) -> 7 days, 0 seniority
    expect(
      calculateVietnamAnnualLeaveEntitlement({
        hireDate: '2026-06-01',
        year: 2026,
        monthsWorkedInYear: 7,
      }),
    ).toEqual({
      baseDays: 7,
      seniorityDays: 0,
      totalDays: 7,
    });
  });

  it('routes <=2 day leave to 1-step LINE_MANAGER and >2 day leave or >4h OT to 2-step approval', () => {
    expect(
      resolveApprovalChain({
        requestType: 'LEAVE',
        leaveCategory: 'ANNUAL_PAID',
        daysOrHours: 2,
        availableAnnualLeaveDays: 10,
      }),
    ).toEqual({
      valid: true,
      steps: ['LINE_MANAGER'],
    });

    expect(
      resolveApprovalChain({
        requestType: 'LEAVE',
        leaveCategory: 'ANNUAL_PAID',
        daysOrHours: 3,
        availableAnnualLeaveDays: 10,
      }),
    ).toEqual({
      valid: true,
      steps: ['LINE_MANAGER', 'ENTITY_HR_ADMIN'],
    });

    expect(
      resolveApprovalChain({
        requestType: 'LEAVE',
        leaveCategory: 'ANNUAL_PAID',
        daysOrHours: 5,
        availableAnnualLeaveDays: 2,
      }).valid,
    ).toBe(false);

    expect(
      resolveApprovalChain({
        requestType: 'OVERTIME',
        daysOrHours: 5,
        availableAnnualLeaveDays: 0,
      }),
    ).toEqual({
      valid: true,
      steps: ['LINE_MANAGER', 'ENTITY_HR_ADMIN'],
    });

    // Early arrival / Late departure -> 1-step LINE_MANAGER
    expect(
      resolveApprovalChain({
        requestType: 'EARLY_ARRIVAL',
        daysOrHours: 1,
        availableAnnualLeaveDays: 0,
      }),
    ).toEqual({
      valid: true,
      steps: ['LINE_MANAGER'],
    });

    // Attendance Claim -> 2-step LINE_MANAGER + ENTITY_HR_ADMIN
    expect(
      resolveApprovalChain({
        requestType: 'ATTENDANCE_CLAIM',
        daysOrHours: 1,
        availableAnnualLeaveDays: 0,
      }),
    ).toEqual({
      valid: true,
      steps: ['LINE_MANAGER', 'ENTITY_HR_ADMIN'],
    });
  });
});
