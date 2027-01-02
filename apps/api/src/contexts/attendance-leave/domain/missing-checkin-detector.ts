export type AttendanceExceptionType =
  | 'MISSING_CHECK_IN'
  | 'MISSING_CHECK_OUT'
  | 'FLAGGED_OUT_OF_ZONE'
  | 'LATE_ARRIVAL';

export interface AttendanceExceptionItem {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeEmail: string;
  workDate: string;
  exceptionType: AttendanceExceptionType;
  detail: string;
}

export interface DetectExceptionsInput {
  workDate: string;
  isHolidayOrWeekend: boolean;
  employees: Array<{
    id: string;
    employeeCode: string;
    fullName: string;
    email: string;
    status: string;
  }>;
  rosteredEmployeeIds: Set<string>;
  approvedLeaveEmployeeIds: Set<string>;
  attendanceByEmployeeId: Map<
    string,
    {
      checkInTime: string | null;
      checkOutTime: string | null;
      lateMinutes: number;
      verificationStatus: string;
      verificationReason: string | null;
    }
  >;
  checkCheckoutMissing?: boolean;
}

/**
 * Pure detector for daily attendance exceptions so HR/system can send targeted
 * In-App + Email reminders to employees who forgot to check in/out or were flagged out-of-zone.
 */
export function detectMissingAttendanceExceptions(
  input: DetectExceptionsInput,
): AttendanceExceptionItem[] {
  const results: AttendanceExceptionItem[] = [];

  for (const emp of input.employees) {
    if (emp.status !== 'ACTIVE') continue;
    if (input.approvedLeaveEmployeeIds.has(emp.id)) continue;

    const scheduledToday = input.rosteredEmployeeIds.has(emp.id) || !input.isHolidayOrWeekend;
    const record = input.attendanceByEmployeeId.get(emp.id);

    if (!record) {
      if (scheduledToday) {
        results.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.fullName,
          employeeEmail: emp.email,
          workDate: input.workDate,
          exceptionType: 'MISSING_CHECK_IN',
          detail: `Chưa ghi nhận giờ chấm công vào ngày ${input.workDate}.`,
        });
      }
      continue;
    }

    if (record.verificationStatus === 'FLAGGED_OUT_OF_ZONE') {
      results.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        employeeEmail: emp.email,
        workDate: input.workDate,
        exceptionType: 'FLAGGED_OUT_OF_ZONE',
        detail: record.verificationReason ?? `Chấm công ngoài vùng ngày ${input.workDate}.`,
      });
    }

    if (input.checkCheckoutMissing && record.checkInTime && !record.checkOutTime) {
      results.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        employeeEmail: emp.email,
        workDate: input.workDate,
        exceptionType: 'MISSING_CHECK_OUT',
        detail: `Đã chấm công vào lúc ${record.checkInTime} nhưng chưa chấm công ra ngày ${input.workDate}.`,
      });
    }

    if (record.lateMinutes > 0) {
      results.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        employeeEmail: emp.email,
        workDate: input.workDate,
        exceptionType: 'LATE_ARRIVAL',
        detail: `Đi muộn ${record.lateMinutes} phút ngày ${input.workDate}.`,
      });
    }
  }

  return results;
}
