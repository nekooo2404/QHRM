import type { AttendancePeriodStatus } from '@qhrm/shared';

export interface DailyAttendanceLogSample {
  workDate: string; // YYYY-MM-DD
  workedHours: number;
  lateMinutes: number;
  otWeekdayHours: number;
  otWeekendHours: number;
  otHolidayHours: number;
  status: string;
}

export interface ApprovedPeriodRequestSample {
  requestType: string;
  leaveCategory: string | null;
  startDate: string;
  daysOrHours: number;
  status: string;
}

export interface AggregatedMonthlyAttendance {
  workedDays: number;
  paidLeaveDays: number;
  lateMinutes: number;
  otHours: number;
  approvedEarlyLateCount: number;
}

const PAID_LEAVE_CATEGORIES = new Set(['ANNUAL_PAID', 'WEDDING_BEREAVEMENT']);

/**
 * Pure domain aggregator converting daily check-in/check-out records and approved leave/OT/early-late
 * requests in a `YYYY-MM` period into deterministic monthly payroll inputs.
 */
export function aggregateMonthlyEmployeeAttendance(input: {
  period: string; // YYYY-MM
  standardShiftHours: number;
  dailyRecords: DailyAttendanceLogSample[];
  approvals: ApprovedPeriodRequestSample[];
}): AggregatedMonthlyAttendance {
  const shiftHours = Math.max(1, input.standardShiftHours);
  let workedDaysRaw = 0;
  let lateMinutes = 0;
  let otHoursRaw = 0;

  for (const rec of input.dailyRecords) {
    if (!rec.workDate.startsWith(input.period)) continue;
    // Cap each calendar work day contribution at 1.0 day; round to 2 decimals per day
    if (rec.workedHours > 0) {
      const dayFraction = Math.min(1, rec.workedHours / shiftHours);
      workedDaysRaw += dayFraction;
    }
    lateMinutes += Math.max(0, Math.round(rec.lateMinutes));
    otHoursRaw +=
      Math.max(0, rec.otWeekdayHours) +
      Math.max(0, rec.otWeekendHours) +
      Math.max(0, rec.otHolidayHours);
  }

  let paidLeaveDaysRaw = 0;
  let approvedEarlyLateCount = 0;

  for (const req of input.approvals) {
    if (req.status !== 'APPROVED') continue;
    if (!req.startDate.startsWith(input.period)) continue;

    if (req.requestType === 'LEAVE' && req.leaveCategory && PAID_LEAVE_CATEGORIES.has(req.leaveCategory)) {
      paidLeaveDaysRaw += Math.max(0, req.daysOrHours);
    } else if (req.requestType === 'EARLY_ARRIVAL' || req.requestType === 'LATE_DEPARTURE') {
      approvedEarlyLateCount += 1;
    }
  }

  return {
    workedDays: Math.round(workedDaysRaw * 100) / 100,
    paidLeaveDays: Math.round(paidLeaveDaysRaw * 100) / 100,
    lateMinutes,
    otHours: Math.round(otHoursRaw * 100) / 100,
    approvedEarlyLateCount,
  };
}

export function validateAttendancePeriodTransition(input: {
  currentStatus: AttendancePeriodStatus;
  targetStatus: AttendancePeriodStatus;
  unresolvedClaimsCount: number;
  pendingApprovalsCount: number;
  allowPendingOverride?: boolean;
}): { allowed: true } | { allowed: false; reason: string } {
  if (input.targetStatus === 'CLOSED') {
    if (input.currentStatus === 'CLOSED') {
      return { allowed: false, reason: 'Kỳ chấm công này đã được chốt (CLOSED).' };
    }
    if (input.unresolvedClaimsCount > 0 && !input.allowPendingOverride) {
      return {
        allowed: false,
        reason: `Còn ${input.unresolvedClaimsCount} khiếu nại sai công (CLAIMED) chưa xử lý. Vui lòng giải quyết trước khi chốt kỳ công.`,
      };
    }
    if (input.pendingApprovalsCount > 0 && !input.allowPendingOverride) {
      return {
        allowed: false,
        reason: `Còn ${input.pendingApprovalsCount} đơn nghỉ phép/OT/giải trình đang chờ duyệt trong kỳ.`,
      };
    }
    return { allowed: true };
  }

  if (input.targetStatus === 'REOPENED') {
    if (input.currentStatus !== 'CLOSED') {
      return { allowed: false, reason: 'Chỉ có thể mở lại kỳ chấm công đang ở trạng thái CLOSED.' };
    }
    return { allowed: true };
  }

  return { allowed: true };
}
