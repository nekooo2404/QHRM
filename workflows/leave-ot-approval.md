# Leave & Overtime Approval

Event-driven loop handling **Employee** leave, overtime, and attendance correction **Approval Requests** with automatic policy checks.

## Trigger

- **Event**: An **Employee** submits an **Approval Request** (`LEAVE`, `OVERTIME`, or `ATTENDANCE_CORRECTION`).

## Automated Work (Push Right)

1. Validates request invariants: date range validity, no overlapping approved requests, and sufficient **Leave Balance** for paid annual leave.
2. Evaluates Vietnam public holidays and **Work Shift** calendar to compute exact working days/hours requested.
3. Checks department staffing overlap (how many teammates in the same **Department** are already approved off during the same dates).
4. Resolves the approval chain from policy:
   - Step 1: `LINE_MANAGER` (always required unless employee is department head).
   - Step 2: `ENTITY_HR_ADMIN` (required if paid/unpaid leave > 2 working days or OT > 4 hours).

## Checkpoint

- **Owner**: Current pending approver (`LINE_MANAGER`, then `ENTITY_HR_ADMIN` if 2-step).
- **Decision**: `Approve` (1-click) or `Reject` (reason required).

## Brief

Shown in the Approval Inbox card:
- **Employee** name, code, **Department**, request type & dates/hours
- Remaining **Leave Balance** before → after approval (for leave)
- Team overlap indicator (e.g., `1/8 teammates off on these dates`)
- Employee note & direct link to employee attendance calendar

## Output & Downstream Effect

- On final approval: deducts **Leave Balance** (for paid leave) or credits OT/corrected punch to `AttendanceRecord` atomically.
- On rejection: restores any pending hold and notifies the **Employee** with the rejection reason.
