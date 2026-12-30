# Monthly Payroll Run

Recurring monthly loop that calculates Vietnam-compliant Gross-to-Net salaries, statutory insurance, and progressive PIT for a **Legal Entity** and publishes immutable **Payslips**.

## Trigger

- **Event**: `AttendancePeriodClosed` emitted for a **Legal Entity** and month, OR
- **Schedule**: 1st business day of the following month at `09:00` (`Asia/Ho_Chi_Minh`) if attendance is locked.

## Automated Work (Push Right)

1. Pins the **Statutory Policy** effective on the period end date (`effective_from <= period_end`).
2. Loads active **Employment Contracts**, salary components (base salary, taxable allowances, non-taxable allowances, dependents count), and locked attendance/OT totals.
3. Computes each **Payslip** via `GrossToNetStrategy`:
   - Pro-rata regular pay + OT pay (150% / 200% / 300% / night +30%)
   - Employee & Employer BHXH/BHYT/BHTN/KPCĐ with statutory salary cap enforcement
   - Progressive 7-bracket Vietnam PIT after personal & dependent deductions
4. Runs variance analysis against the previous `LOCKED` **Payroll Run** and flags any **Employee** with >15% net pay variance or negative net pay.
5. Transitions `PayrollRun` from `DRAFT` → `CALCULATED`.

## Checkpoints

1. **Review Checkpoint (`PAYROLL_ADMIN`)**: Reviews variance brief and marks `CALCULATED` → `REVIEWED`.
2. **Approval & Lock Checkpoint (`COMPANY_OWNER` / `TENANT_ADMIN`)**: Final sign-off transitions `REVIEWED` → `APPROVED` → `LOCKED`.

## Brief

Decision-ready executive summary:
- **Legal Entity**, period, pinned **Statutory Policy** effective date
- Total Gross, Total Employer Insurance Cost, Total Employee Tax + Insurance, Total Net Payable
- Month-over-month variance (% and VND delta)
- Flagged anomalies list (top variances, new hires pro-rated, terminated employees)
- Link to full payroll table and individual **Payslip** preview

## Output & Downstream Effect

- `LOCKED` freezes every **Payslip** snapshot permanently (no retroactive mutation).
- Makes **Payslips** visible in each **Employee**'s ESS portal (`My Space`) with printable/PDF view.
