import type { ApprovalRequestType, LeaveCategory } from '@qhrm/shared';

export interface ShiftSchedule {
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  breakMinutes: number;
  graceMinutes: number;
  standardHours: number;
}

export interface DailyAttendanceInput {
  shift: ShiftSchedule;
  checkInTime: string | null; // HH:mm
  checkOutTime: string | null; // HH:mm
}

export interface DailyAttendanceEvaluation {
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workedHours: number;
  status: 'PRESENT' | 'LATE' | 'MISSING_CHECKOUT' | 'ABSENT';
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function evaluateDailyAttendance(input: DailyAttendanceInput): DailyAttendanceEvaluation {
  const { shift, checkInTime, checkOutTime } = input;
  if (!checkInTime) {
    return { lateMinutes: 0, earlyLeaveMinutes: 0, workedHours: 0, status: 'ABSENT' };
  }

  const shiftStart = parseMinutes(shift.startTime);
  const shiftEnd = parseMinutes(shift.endTime);
  const actualIn = parseMinutes(checkInTime);

  const rawLate = Math.max(0, actualIn - shiftStart);
  const lateMinutes = rawLate > shift.graceMinutes ? rawLate : 0;

  if (!checkOutTime) {
    return { lateMinutes, earlyLeaveMinutes: 0, workedHours: 0, status: 'MISSING_CHECKOUT' };
  }

  const actualOut = parseMinutes(checkOutTime);
  const earlyLeaveMinutes = Math.max(0, shiftEnd - actualOut);
  const rawWorkedMinutes = Math.max(0, actualOut - actualIn - shift.breakMinutes);
  const workedHours = Math.round((rawWorkedMinutes / 60) * 100) / 100;

  return {
    lateMinutes,
    earlyLeaveMinutes,
    workedHours,
    status: lateMinutes > 0 ? 'LATE' : 'PRESENT',
  };
}

export interface LeaveEntitlementInput {
  hireDate: string; // YYYY-MM-DD
  year: number;
  monthsWorkedInYear: number;
}

export function calculateVietnamAnnualLeaveEntitlement(input: LeaveEntitlementInput): {
  baseDays: number;
  seniorityDays: number;
  totalDays: number;
} {
  const hireYear = Number(input.hireDate.slice(0, 4));
  const fullYearsOfService = Math.max(0, input.year - hireYear);
  const seniorityDays = Math.floor(fullYearsOfService / 5);
  const clampedMonths = Math.max(0, Math.min(12, input.monthsWorkedInYear));
  const baseDays = clampedMonths; // 1 day per worked month (12 days/year per VN Labor Code Art. 113)

  return {
    baseDays,
    seniorityDays,
    totalDays: baseDays + seniorityDays,
  };
}

export interface ApprovalChainInput {
  requestType: ApprovalRequestType;
  leaveCategory?: LeaveCategory;
  daysOrHours: number;
  availableAnnualLeaveDays: number;
}

export function resolveApprovalChain(
  input: ApprovalChainInput,
): { valid: true; steps: Array<'LINE_MANAGER' | 'ENTITY_HR_ADMIN'> } | { valid: false; reason: string } {
  if (input.daysOrHours <= 0) {
    return { valid: false, reason: 'Số ngày hoặc số giờ yêu cầu phải lớn hơn 0.' };
  }

  if (
    input.requestType === 'LEAVE' &&
    input.leaveCategory === 'ANNUAL_PAID' &&
    input.daysOrHours > input.availableAnnualLeaveDays
  ) {
    return {
      valid: false,
      reason: `Số ngày phép năm còn lại (${input.availableAnnualLeaveDays}) không đủ cho yêu cầu ${input.daysOrHours} ngày.`,
    };
  }

  if (input.requestType === 'ATTENDANCE_CLAIM') {
    return { valid: true, steps: ['LINE_MANAGER', 'ENTITY_HR_ADMIN'] };
  }

  if (input.requestType === 'EARLY_ARRIVAL' || input.requestType === 'LATE_DEPARTURE') {
    return { valid: true, steps: ['LINE_MANAGER'] };
  }

  if (input.requestType === 'LEAVE' && input.daysOrHours > 2) {
    return { valid: true, steps: ['LINE_MANAGER', 'ENTITY_HR_ADMIN'] };
  }

  if (input.requestType === 'OVERTIME' && input.daysOrHours > 4) {
    return { valid: true, steps: ['LINE_MANAGER', 'ENTITY_HR_ADMIN'] };
  }

  return { valid: true, steps: ['LINE_MANAGER'] };
}

export function buildPersonalAttendanceEmail(params: {
  employeeCode: string;
  employeeName: string;
  employeeEmail: string;
  legalEntityName: string;
  period: string;
  workedDays: number;
  lateMinutes: number;
  otHours: number;
  approvedEarlyLateCount: number;
}) {
  return {
    to: params.employeeEmail,
    subject: `[${params.legalEntityName}] Xác nhận bảng chấm công cá nhân kỳ ${params.period} — ${params.employeeCode}`,
    bodyText: [
      `Kính gửi ${params.employeeName} (${params.employeeCode}),`,
      ``,
      `Dưới đây là tổng hợp chấm công cá nhân của riêng bạn trong kỳ ${params.period}:`,
      `- Số ngày công ghi nhận: ${params.workedDays} ngày`,
      `- Tổng phút đi muộn: ${params.lateMinutes} phút`,
      `- Tổng giờ OT đã duyệt: ${params.otHours} giờ`,
      `- Đăng ký đi sớm / về muộn đã được Quản lý duyệt: ${params.approvedEarlyLateCount} lần`,
      ``,
      `Vui lòng truy cập Cổng Cá nhân (ESS) để bấm "Xác nhận chấm công" hoặc gửi "Khiếu nại sai công (Claim)" để Quản lý trực tiếp và Nhân sự rà soát trước khi chốt lương.`,
    ].join('\n'),
  };
}
