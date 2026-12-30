# Monthly Attendance Close

Recurring monthly loop that reconciles daily attendance logs, approved leave, and overtime for a **Legal Entity** before payroll calculation.

## Trigger

- **Schedule**: Last business day of the payroll period at `18:00` local time (`Asia/Ho_Chi_Minh`), OR
- **Event**: Manual trigger by `ENTITY_HR_ADMIN` on the Attendance Matrix screen.

## Automated Work (Push Right)

Before involving the human reviewer, the system automatically:
1. Aggregates all `AttendanceRecord` entries for active **Employees** in the target **Legal Entity** for the month.
2. Reconciles approved paid/unpaid leave and Vietnam public holidays against scheduled **Work Shifts**.
3. Computes standard working days, actual worked days, paid leave days, unpaid leave days, late minutes, early leave minutes, and categorized OT hours (weekday 150%, weekend 200%, holiday 300%, night +30%).
4. Flags anomalies: missing check-out, unexcused absences, pending **Approval Requests** not yet resolved, or late arrivals exceeding threshold.

## Checkpoint

- **Owner**: `ENTITY_HR_ADMIN` (for the target **Legal Entity**).
- **Decision**: `Approve & Lock Attendance` or `Return for Correction` (per flagged employee).

## Brief

Decision-ready summary shown in the Attendance Close panel:
- Period & **Legal Entity** name
- Total active **Employees** reconciled vs. flagged anomaly count
- Pending **Approval Requests** blocking clean close (with 1-click jump)
- Total OT hours & unpaid leave days vs. previous month delta
- Direct link to the monthly Attendance Matrix filtered to anomalies only

## Output & Downstream Effect

- Marks the monthly attendance period as `LOCKED` for that **Legal Entity**.
- Emits `AttendancePeriodClosed` domain event, unlocking `Monthly Payroll Run` calculation.
