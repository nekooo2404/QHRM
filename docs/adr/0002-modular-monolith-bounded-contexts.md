# 0002 — Modular Monolith with Four Clean-Architecture Bounded Contexts

The backend is a single NestJS Modular Monolith partitioned into four strictly isolated Bounded Contexts (`iam`, `core-hr`, `attendance-leave`, `payroll`), each structured in four inward-pointing layers: `domain` (pure TypeScript, zero framework or ORM imports), `application` (use cases and ports), `infrastructure` (Drizzle repositories and external adapters), and `presentation` (HTTP controllers and DTOs).

## Considered Options

- **Four separate microservices**: rejected because distributed transactions across Attendance, Core HR, and Payroll create unnecessary operational overhead for Phase 1.
- **Layered CRUD monolith (shared ORM entities)**: rejected because ORM models leak into business rules and make pure TDD slow and brittle.

## Consequences

- Bounded Contexts never import another context's database tables or internal repositories; cross-context reads and writes pass through explicit Public Facades or Domain Events.
- All critical business rules (Vietnam BHXH caps, 7-bracket PIT, leave accrual, shift evaluation, payroll immutability, RBAC scoping) are tested in milliseconds with pure Vitest unit tests.
