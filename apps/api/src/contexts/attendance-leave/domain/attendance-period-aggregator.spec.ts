import { describe, it, expect } from 'vitest';
import {
  aggregateMonthlyEmployeeAttendance,
  validateAttendancePeriodTransition,
} from './attendance-period-aggregator';

describe('Attendance-Leave — Monthly Period Aggregation & Close Guard', () => {
  it('aggregates daily worked hours, paid leaves, OT, late minutes, and early/late approvals accurately', () => {
    const result = aggregateMonthlyEmployeeAttendance({
      period: '2026-12',
      standardShiftHours: 8,
      dailyRecords: [
        { workDate: '2026-12-01', workedHours: 8, lateMinutes: 0, otWeekdayHours: 0, otWeekendHours: 0, otHolidayHours: 0, status: 'PRESENT' },
        { workDate: '2026-12-02', workedHours: 10, lateMinutes: 15, otWeekdayHours: 2, otWeekendHours: 0, otHolidayHours: 0, status: 'LATE' },
        { workDate: '2026-12-03', workedHours: 4, lateMinutes: 0, otWeekdayHours: 0, otWeekendHours: 0, otHolidayHours: 0, status: 'PRESENT' },
        // Different period record must be ignored
        { workDate: '2026-11-30', workedHours: 8, lateMinutes: 30, otWeekdayHours: 4, otWeekendHours: 0, otHolidayHours: 0, status: 'LATE' },
      ],
      approvals: [
        { requestType: 'LEAVE', leaveCategory: 'ANNUAL_PAID', startDate: '2026-12-04', daysOrHours: 1.5, status: 'APPROVED' },
        { requestType: 'LEAVE', leaveCategory: 'UNPAID', startDate: '2026-12-08', daysOrHours: 1, status: 'APPROVED' },
        { requestType: 'LEAVE', leaveCategory: 'ANNUAL_PAID', startDate: '2026-12-10', daysOrHours: 2, status: 'PENDING_HR' },
        { requestType: 'EARLY_ARRIVAL', leaveCategory: null, startDate: '2026-12-05', daysOrHours: 1, status: 'APPROVED' },
        { requestType: 'LATE_DEPARTURE', leaveCategory: null, startDate: '2026-12-06', daysOrHours: 1, status: 'APPROVED' },
      ],
    });

    // 1.0 + 1.0 (capped) + 0.5 = 2.5 worked days
    expect(result.workedDays).toBe(2.5);
    expect(result.paidLeaveDays).toBe(1.5);
    expect(result.lateMinutes).toBe(15);
    expect(result.otHours).toBe(2);
    expect(result.approvedEarlyLateCount).toBe(2);
  });

  it('blocks closing a period with unresolved claims or pending approvals unless override is enabled', () => {
    expect(
      validateAttendancePeriodTransition({
        currentStatus: 'OPEN',
        targetStatus: 'CLOSED',
        unresolvedClaimsCount: 1,
        pendingApprovalsCount: 0,
      }).allowed,
    ).toBe(false);

    expect(
      validateAttendancePeriodTransition({
        currentStatus: 'OPEN',
        targetStatus: 'CLOSED',
        unresolvedClaimsCount: 0,
        pendingApprovalsCount: 2,
      }).allowed,
    ).toBe(false);

    expect(
      validateAttendancePeriodTransition({
        currentStatus: 'OPEN',
        targetStatus: 'CLOSED',
        unresolvedClaimsCount: 0,
        pendingApprovalsCount: 0,
      }).allowed,
    ).toBe(true);

    expect(
      validateAttendancePeriodTransition({
        currentStatus: 'CLOSED',
        targetStatus: 'REOPENED',
        unresolvedClaimsCount: 0,
        pendingApprovalsCount: 0,
      }).allowed,
    ).toBe(true);

    expect(
      validateAttendancePeriodTransition({
        currentStatus: 'OPEN',
        targetStatus: 'REOPENED',
        unresolvedClaimsCount: 0,
        pendingApprovalsCount: 0,
      }).allowed,
    ).toBe(false);
  });
});
