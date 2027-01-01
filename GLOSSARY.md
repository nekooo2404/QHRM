# QHRM — Multi-Tenant HRM

Domain vocabulary for QHRM, a multi-tenant Human Resource Management system integrated with the Enterprise SSO control plane and modeled around Vietnam labor compliance.

## Language

### Organization & Multi-Tenancy

**Enterprise**:
A customer organization subscribed to QHRM via SSO, serving as the top-level data isolation boundary.
_Avoid_: Customer, account, client, tenant

**Legal Entity**:
A registered company, subsidiary, or legal branch belonging to an **Enterprise**, with its own tax code, payroll policy, and organizational hierarchy.
_Avoid_: Company, sub-tenant, office, unit

**Tenant Realm**:
The isolated authentication namespace in SSO belonging to one **Enterprise**.
_Avoid_: Directory, domain, pool

**Department**:
An organizational unit within a **Legal Entity** that groups **Employees** under a reporting hierarchy.
_Avoid_: Team, group, division

### Roles & Governance

**Global Admin**:
A platform operator who onboards **Enterprises**, provisions each **Company Owner**, and sets the **Entitlement Ceiling**.
_Avoid_: Superuser, root, system admin

**Company Owner**:
The primary administrator of an **Enterprise** who governs all **Legal Entities**, cross-entity transfers, and **App Admin** delegation.
_Avoid_: Tenant admin, boss, master user

**App Admin**:
An **Employee** designated by the **Company Owner** to administer operations inside a specific software product or **Legal Entity**.
_Avoid_: Module manager, sub-admin

**Entitlement Ceiling**:
The maximum set of modules, features, seat quota, and subscription term authorized by SSO for an **Enterprise**; no role inside QHRM may exceed it.
_Avoid_: License, plan, permission limit

**Grace Period**:
The post-expiration window during which an **Enterprise** receives renewal warnings before transitioning to read-only preservation.
_Avoid_: Trial window, suspension delay

**Access Request**:
A guided request submitted when an **Employee** attempts an ungranted capability or when a **Company Owner** requests an unsubscribed module, replacing raw forbidden errors.
_Avoid_: 403 ticket, support request

### Core HR & Identity

**Employee**:
A person employed by a **Legal Entity**, uniquely identified within an **Enterprise** by an employee code and linked to an SSO identity via **Identity Lifecycle**.
_Avoid_: Staff, worker, member, user

**Employment Contract**:
A formal agreement between a **Legal Entity** and an **Employee** defining contract type, effective period, base salary, allowances, and probation terms under Vietnam Labor Law.
_Avoid_: Offer, agreement, job record

**Entity Transfer**:
A recorded movement of an **Employee** from one **Legal Entity** to another within the same **Enterprise**, preserving employment continuity and seniority.
_Avoid_: Reassignment, move

**Identity Lifecycle**:
The single seam responsible for bidirectional, version-guarded synchronization of core identity attributes between QHRM and SSO **Core HRM**.
_Avoid_: User sync, profile sync

### Time, Attendance & Leave

**Work Shift**:
A scheduled working window defining start time, end time, break duration, grace minutes, and standard working hours for a **Legal Entity**.
_Avoid_: Schedule, timetable

**Attendance Record**:
A daily log of an **Employee**'s check-in, check-out, late arrival, early departure, worked hours, and overtime hours evaluated against their **Work Shift**.
_Avoid_: Timesheet row, punch log

**Leave Balance**:
The remaining paid annual leave entitlement of an **Employee** for a calendar year, accrued monthly with Vietnam statutory seniority increments.
_Avoid_: Leave quota, PTO bank

**Approval Request**:
A formal submission by an **Employee** for leave, overtime, or attendance correction routed through a configurable multi-step approval chain.
_Avoid_: Ticket, form, application

### Payroll

**Statutory Policy**:
An effective-dated schedule of Vietnam social insurance rates, salary caps, and progressive personal income tax brackets used during payroll calculation.
_Avoid_: Tax table, rate config

**Payroll Run**:
A monthly payroll batch for a **Legal Entity** that progresses through `DRAFT`, `CALCULATED`, `REVIEWED`, `APPROVED`, and immutable `LOCKED` states.
_Avoid_: Payroll batch, salary cycle

**Payslip**:
An immutable breakdown of an **Employee**'s gross earnings, taxable and non-taxable allowances, overtime pay, mandatory insurance deductions, personal income tax, and net pay within a **Payroll Run**.
_Avoid_: Salary slip, pay stub
