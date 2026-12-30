# 0004 — Effective-Dated Vietnam Payroll Policies and Immutable Payroll Runs

All Vietnam statutory insurance rates, salary caps, regional minimum wages, personal/dependent tax deductions, and 7-bracket progressive PIT schedules are stored in effective-dated (`effective_from`) policy tables rather than hardcoded constants. Each monthly `PayrollRun` follows a strict state machine (`DRAFT -> CALCULATED -> REVIEWED -> APPROVED -> LOCKED`) where `LOCKED` freezes every `Payslip` snapshot permanently.

## Considered Options

- **Hardcoded statutory rates in application code**: rejected because Vietnam base salary caps and tax deduction thresholds change by government decree, and historical recalculations must reproduce past months accurately.
- **Editable historical payroll runs**: rejected because mutating closed payroll breaks accounting and audit compliance.

## Consequences

- Every `PayrollRun` pins the exact `StatutoryPolicy` effective on its payroll period end date.
- Corrections to a `LOCKED` period are recorded as dated adjustment lines in a subsequent `PayrollRun`.
- Phase 1 implements `GrossToNetStrategy`; the calculator seam accepts a strategy interface so `NetToGrossStrategy` can be added without modifying the payroll orchestrator.
