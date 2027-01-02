import { describe, expect, it } from 'vitest';
import { detectMissingAttendanceExceptions } from './missing-checkin-detector';

describe('Missing Check-in / Out-of-Zone Exception Detector (Wave 1)', () => {
  it('detects MISSING_CHECK_IN, MISSING_CHECK_OUT, LATE_ARRIVAL, and FLAGGED_OUT_OF_ZONE while skipping approved leave', () => {
    const result = detectMissingAttendanceExceptions({
      workDate: '2027-01-04',
      isHolidayOrWeekend: false,
      employees: [
        { id: 'e1', employeeCode: 'NV01', fullName: 'Nguyễn An', email: 'an@qts.vn', status: 'ACTIVE' },
        { id: 'e2', employeeCode: 'NV02', fullName: 'Trần Bình', email: 'binh@qts.vn', status: 'ACTIVE' },
        { id: 'e3', employeeCode: 'NV03', fullName: 'Lê Chi', email: 'chi@qts.vn', status: 'ACTIVE' },
        { id: 'e4', employeeCode: 'NV04', fullName: 'Phạm Dung', email: 'dung@qts.vn', status: 'TERMINATED' },
      ],
      rosteredEmployeeIds: new Set(['e1', 'e2']),
      approvedLeaveEmployeeIds: new Set(['e3']),
      attendanceByEmployeeId: new Map([
        [
          'e2',
          {
            checkInTime: '08:25',
            checkOutTime: null,
            lateMinutes: 25,
            verificationStatus: 'FLAGGED_OUT_OF_ZONE',
            verificationReason: 'Cách Trụ sở 520m',
          },
        ],
      ]),
      checkCheckoutMissing: true,
    });

    expect(result.map((r) => `${r.employeeCode}:${r.exceptionType}`)).toEqual([
      'NV01:MISSING_CHECK_IN',
      'NV02:FLAGGED_OUT_OF_ZONE',
      'NV02:MISSING_CHECK_OUT',
      'NV02:LATE_ARRIVAL',
    ]);
  });
});
