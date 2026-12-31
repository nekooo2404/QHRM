import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type {
  ContractType,
  HrDocumentCategory,
  HrmIdentityEventPayload,
  RequestContextActor,
  SystemRole,
} from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { ObjectStorageService } from '../../../infrastructure/storage/object-storage.service';
import { VaultKmsService } from '../../../infrastructure/storage/vault-kms.service';
import {
  approvalRequests,
  attendanceConfirmations,
  attendanceRecords,
  departments,
  employees,
  employmentContracts,
  entityTransfers,
  hrDocuments,
  leaveBalances,
  legalEntities,
  payrollRuns,
  payslips,
  ssoOutboxEvents,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { authorizeAction, getRoleScope } from '../../iam/domain/rbac-policy';
import { evaluateEntitlementCeiling } from '../../iam/domain/entitlement-guard';
import {
  SSO_INTEGRATION_PORT,
  type SsoIntegrationPort,
} from '../../iam/application/sso-integration.port';
import {
  evaluateContractExpiry,
  recommendNextContractType,
  validateEntityTransfer,
} from '../domain/contract-and-transfer';
import {
  auditEmployeeDocuments,
  canDownloadRawDocument,
  decryptWithKey,
  encryptWithKey,
  validateDocumentBinary,
  validateHrDocumentUpload,
} from '../domain/document-vault';
import { DocumentPageRendererService } from '../infrastructure/document-page-renderer.service';
import { AttendanceExcelImporterService } from '../../attendance-leave/infrastructure/attendance-excel-importer.service';

export interface ListEmployeesQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  legalEntityId?: string;
  departmentId?: string;
  contractType?: string;
  status?: string;
  missingDocsOnly?: boolean;
}

@Injectable()
export class CoreHrUseCases {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(SSO_INTEGRATION_PORT) private readonly ssoPort: SsoIntegrationPort,
    @Inject(ObjectStorageService) private readonly objectStorage: ObjectStorageService,
    @Inject(VaultKmsService) private readonly vaultKms: VaultKmsService,
    @Inject(DocumentPageRendererService) private readonly pageRenderer: DocumentPageRendererService,
    @Inject(AttendanceExcelImporterService) private readonly excelImporter: AttendanceExcelImporterService,
  ) {}

  private scopeEmployeesByRole<T extends { id: string; legalEntityId: string; departmentId: string | null }>(
    actor: RequestContextActor,
    rows: T[],
  ): T[] {
    const scope = getRoleScope(actor.role);
    return rows.filter((e) => {
      if (actor.legalEntityId && e.legalEntityId !== actor.legalEntityId) return false;
      if (scope === 'LEGAL_ENTITY' && !actor.allowedLegalEntityIds.includes(e.legalEntityId)) {
        return false;
      }
      if (scope === 'DEPARTMENT' && actor.departmentId && e.departmentId !== actor.departmentId) {
        return false;
      }
      if (scope === 'SELF' && e.id !== actor.employeeId) {
        return false;
      }
      return true;
    });
  }

  private canViewSensitiveCompensation(role: SystemRole): boolean {
    return role === 'TENANT_ADMIN' || role === 'ENTITY_HR_ADMIN' || role === 'PAYROLL_ADMIN';
  }

  async getOverview(actor: RequestContextActor) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const today = new Date(`${todayIso}T00:00:00.000Z`);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allEntities, allContracts, allAttendance, allApprovals, allRuns, allDocs] =
        await Promise.all([
          db.select().from(employees),
          db.select().from(legalEntities),
          db.select().from(employmentContracts),
          db.select().from(attendanceRecords).orderBy(desc(attendanceRecords.workDate)).limit(500),
          db.select().from(approvalRequests),
          db.select().from(payrollRuns).orderBy(desc(payrollRuns.createdAt)),
          db.select({ employeeId: hrDocuments.employeeId, category: hrDocuments.category }).from(hrDocuments),
        ]);

      const scopedEmps = this.scopeEmployeesByRole(actor, allEmps);
      const empMap = new Map(scopedEmps.map((e) => [e.id, e]));
      const leMap = new Map(allEntities.map((le) => [le.id, le]));

      const expiringContracts = allContracts
        .filter((c) => empMap.has(c.employeeId) && c.status === 'ACTIVE')
        .map((c) => {
          const emp = empMap.get(c.employeeId)!;
          const le = leMap.get(c.legalEntityId);
          const assessment = evaluateContractExpiry(c.endDate, today);
          return {
            contractId: c.id,
            contractNumber: c.contractNumber,
            contractType: c.contractType,
            endDate: c.endDate,
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            legalEntityName: le?.name ?? '',
            daysRemaining: assessment.daysRemaining,
            urgency: assessment.urgency,
            recommendedNextType: recommendNextContractType(
              c.contractType as ContractType,
              c.priorFixedTermCount,
            ),
          };
        })
        .filter((x) => x.urgency !== 'NONE')
        .sort((a, b) => (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999));

      // Latest recorded workDate if today has no punches yet
      const latestDate =
        allAttendance.find((a) => a.workDate === todayIso)?.workDate ?? allAttendance[0]?.workDate ?? todayIso;
      const todayAttendance = allAttendance.filter((a) => a.workDate === latestDate && empMap.has(a.employeeId));

      const pendingApprovals = allApprovals.filter(
        (a) =>
          empMap.has(a.employeeId) &&
          (a.status === 'PENDING_MANAGER' || a.status === 'PENDING_HR'),
      );
      const scopedRuns = allRuns.filter(
        (r) =>
          (!actor.legalEntityId || r.legalEntityId === actor.legalEntityId) &&
          actor.allowedLegalEntityIds.includes(r.legalEntityId),
      );

      const canSeePayroll = this.canViewSensitiveCompensation(actor.role);

      return {
        kpis: {
          totalActiveEmployees: scopedEmps.filter((e) => e.status === 'ACTIVE').length,
          legalEntityCount: allEntities.length,
          presentTodayCount: todayAttendance.filter(
            (a) => a.status === 'PRESENT' || a.status === 'LATE',
          ).length,
          attendanceAnomaliesCount: todayAttendance.filter(
            (a) => a.status === 'MISSING_CHECKOUT' || a.status === 'LATE',
          ).length,
          pendingApprovalsCount: pendingApprovals.length,
          expiringContractsCount: expiringContracts.length,
        },
        onboarding: {
          hasLegalEntities: allEntities.length > 0,
          hasEmployees: allEmps.length > 0,
          hasDocuments: allDocs.length > 0,
          hasAttendance: allAttendance.length > 0,
          hasPayrollRuns: allRuns.length > 0,
        },
        expiringContracts,
        latestPayrollRun: canSeePayroll ? (scopedRuns[0] ?? null) : null,
      };
    });
  }

  async listEmployees(actor: RequestContextActor, query: ListEmployeesQuery = {}) {
    const page = Math.max(1, Number(query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20)));
    const canSeeSalary = this.canViewSensitiveCompensation(actor.role);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allEntities, allDepts, allContracts, allTransfers, allDocs] = await Promise.all([
        db.select().from(employees).orderBy(employees.employeeCode),
        db.select().from(legalEntities),
        db.select().from(departments),
        db.select().from(employmentContracts),
        db.select().from(entityTransfers).orderBy(desc(entityTransfers.createdAt)),
        db.select({ employeeId: hrDocuments.employeeId, category: hrDocuments.category }).from(hrDocuments),
      ]);

      const leMap = new Map(allEntities.map((le) => [le.id, le]));
      const deptMap = new Map(allDepts.map((d) => [d.id, d]));

      const docsByEmp = new Map<string, HrDocumentCategory[]>();
      for (const d of allDocs) {
        const list = docsByEmp.get(d.employeeId) ?? [];
        list.push(d.category as HrDocumentCategory);
        docsByEmp.set(d.employeeId, list);
      }

      const scopedEmps = this.scopeEmployeesByRole(actor, allEmps);

      const enriched = scopedEmps.map((e) => {
        const le = leMap.get(e.legalEntityId);
        const dept = e.departmentId ? deptMap.get(e.departmentId) : undefined;
        const contract = allContracts.find((c) => c.employeeId === e.id && c.status === 'ACTIVE');
        const compliance = auditEmployeeDocuments({
          employeeStatus: e.status as 'ACTIVE' | 'TERMINATED',
          uploadedCategories: docsByEmp.get(e.id) ?? [],
        });

        const isSelf = e.id === actor.employeeId;
        const allowPii = canSeeSalary || isSelf;

        return {
          ...e,
          nationalId: allowPii ? e.nationalId : `********${e.nationalId.slice(-4)}`,
          phone: allowPii ? e.phone : `******${e.phone.slice(-4)}`,
          bankAccountNumber: allowPii ? e.bankAccountNumber : '',
          fullName: `${e.lastName} ${e.firstName}`,
          legalEntityCode: le?.code ?? '',
          legalEntityName: le?.name ?? '',
          departmentName: dept?.name ?? '',
          missingDocCategories: compliance.missingCategories,
          isDocCompliant: compliance.isCompliant,
          contract: contract
            ? {
                ...contract,
                baseSalaryVnd: allowPii ? contract.baseSalaryVnd : 0,
                insuranceSalaryVnd: allowPii ? contract.insuranceSalaryVnd : 0,
                taxableAllowanceVnd: allowPii ? contract.taxableAllowanceVnd : 0,
                nonTaxableAllowanceVnd: allowPii ? contract.nonTaxableAllowanceVnd : 0,
              }
            : null,
        };
      });

      const q = (query.search ?? '').trim().toLowerCase();
      const filtered = enriched.filter((e) => {
        if (query.legalEntityId && query.legalEntityId !== 'ALL' && e.legalEntityId !== query.legalEntityId) {
          return false;
        }
        if (query.departmentId && query.departmentId !== 'ALL' && e.departmentId !== query.departmentId) {
          return false;
        }
        if (query.status && query.status !== 'ALL' && e.status !== query.status) {
          return false;
        }
        if (query.contractType && query.contractType !== 'ALL' && e.contract?.contractType !== query.contractType) {
          return false;
        }
        if (query.missingDocsOnly && e.isDocCompliant) {
          return false;
        }
        if (q) {
          const hit =
            e.fullName.toLowerCase().includes(q) ||
            e.employeeCode.toLowerCase().includes(q) ||
            e.email.toLowerCase().includes(q) ||
            e.departmentName.toLowerCase().includes(q) ||
            e.legalEntityCode.toLowerCase().includes(q) ||
            e.jobTitle.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      });

      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      const start = (safePage - 1) * pageSize;
      const items = filtered.slice(start, start + pageSize);

      return {
        employees: items,
        pagination: { page: safePage, pageSize, total, totalPages },
        departments: allDepts.filter(
          (d) =>
            (!actor.legalEntityId || d.legalEntityId === actor.legalEntityId) &&
            actor.allowedLegalEntityIds.includes(d.legalEntityId),
        ),
        transfers: allTransfers,
      };
    });
  }

  async getEmployeeProfile360(actor: RequestContextActor, employeeId: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
      if (!emp) {
        throw new BadRequestException('Không tìm thấy hồ sơ nhân sự trong Enterprise hiện tại.');
      }

      // Enforce DataScope (SELF / DEPARTMENT / LEGAL_ENTITY / ENTERPRISE)
      const isSelf = emp.id === actor.employeeId;
      if (!isSelf) {
        const auth = authorizeAction(actor, 'employee:read', {
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          departmentId: emp.departmentId,
          employeeId: emp.id,
        });
        if (!auth.allowed) {
          throw new ForbiddenException(auth.guidedError);
        }
      }

      const canSeeComp = isSelf || this.canViewSensitiveCompensation(actor.role);

      const [[le], deptRows, contracts, docs, transfers, balances, recentAttendance, recentApprovals, empPayslips, allRuns] =
        await Promise.all([
          db.select().from(legalEntities).where(eq(legalEntities.id, emp.legalEntityId)).limit(1),
          emp.departmentId
            ? db.select().from(departments).where(eq(departments.id, emp.departmentId)).limit(1)
            : Promise.resolve([]),
          db
            .select()
            .from(employmentContracts)
            .where(eq(employmentContracts.employeeId, emp.id))
            .orderBy(desc(employmentContracts.startDate)),
          db
            .select()
            .from(hrDocuments)
            .where(eq(hrDocuments.employeeId, emp.id))
            .orderBy(desc(hrDocuments.uploadedAt)),
          db
            .select()
            .from(entityTransfers)
            .where(eq(entityTransfers.employeeId, emp.id))
            .orderBy(desc(entityTransfers.createdAt)),
          db
            .select()
            .from(leaveBalances)
            .where(eq(leaveBalances.employeeId, emp.id))
            .orderBy(desc(leaveBalances.year)),
          db
            .select()
            .from(attendanceRecords)
            .where(eq(attendanceRecords.employeeId, emp.id))
            .orderBy(desc(attendanceRecords.workDate))
            .limit(15),
          db
            .select()
            .from(approvalRequests)
            .where(eq(approvalRequests.employeeId, emp.id))
            .orderBy(desc(approvalRequests.createdAt))
            .limit(10),
          canSeeComp
            ? db.select().from(payslips).where(eq(payslips.employeeId, emp.id))
            : Promise.resolve([]),
          db.select().from(payrollRuns),
        ]);

      const runMap = new Map(allRuns.map((r) => [r.id, r]));
      const compliance = auditEmployeeDocuments({
        employeeStatus: emp.status as 'ACTIVE' | 'TERMINATED',
        uploadedCategories: docs.map((d) => d.category as HrDocumentCategory),
      });

      return {
        employee: {
          ...emp,
          fullName: `${emp.lastName} ${emp.firstName}`,
          nationalId: canSeeComp ? emp.nationalId : `********${emp.nationalId.slice(-4)}`,
          phone: canSeeComp ? emp.phone : `******${emp.phone.slice(-4)}`,
          legalEntityCode: le?.code ?? '',
          legalEntityName: le?.name ?? '',
          departmentName: deptRows[0]?.name ?? '',
        },
        canDownloadRaw: canDownloadRawDocument(actor.role),
        compliance,
        contracts: contracts.map((c) => ({
          ...c,
          baseSalaryVnd: canSeeComp ? c.baseSalaryVnd : 0,
          insuranceSalaryVnd: canSeeComp ? c.insuranceSalaryVnd : 0,
          taxableAllowanceVnd: canSeeComp ? c.taxableAllowanceVnd : 0,
          nonTaxableAllowanceVnd: canSeeComp ? c.nonTaxableAllowanceVnd : 0,
        })),
        documents: docs.map((d) => ({
          id: d.id,
          category: d.category,
          fileName: d.fileName,
          mimeType: d.mimeType,
          uploadedBy: d.uploadedBy,
          uploadedAt: d.uploadedAt.toISOString(),
          algorithm: d.algorithm,
          storageBucket: d.storageBucket,
          objectKey: d.objectKey,
          kmsKeyRef: d.kmsKeyRef,
          byteLength: d.byteLength,
          sha256Short: d.sha256.slice(0, 12),
        })),
        transfers,
        leaveBalances: balances.map((b) => ({
          ...b,
          entitledDays: Number(b.entitledDays),
          seniorityDays: Number(b.seniorityDays),
          carriedOverDays: Number(b.carriedOverDays),
          usedDays: Number(b.usedDays),
          pendingDays: Number(b.pendingDays),
        })),
        recentAttendance: recentAttendance.map((a) => ({
          ...a,
          workedHours: Number(a.workedHours),
          otWeekdayHours: Number(a.otWeekdayHours),
        })),
        recentApprovals: recentApprovals.map((r) => ({
          ...r,
          daysOrHours: Number(r.daysOrHours),
        })),
        payslips: empPayslips.map((s) => {
          const run = runMap.get(s.payrollRunId);
          return {
            ...s,
            workedDays: Number(s.workedDays),
            paidLeaveDays: Number(s.paidLeaveDays),
            periodMonth: run?.periodMonth ?? 0,
            periodYear: run?.periodYear ?? 0,
            runStatus: run?.status ?? 'CALCULATED',
          };
        }),
      };
    });
  }

  async createEmployee(
    actor: RequestContextActor,
    body: {
      legalEntityId: string;
      departmentId: string;
      employeeCode: string;
      email: string;
      firstName: string;
      lastName: string;
      jobTitle: string;
      role?: SystemRole;
      dependentsCount?: number;
      baseSalaryVnd: number;
      contractType: ContractType;
      nationalId?: string;
      phone?: string;
      bankName?: string;
      bankAccountNumber?: string;
      bankBranch?: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'employee:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentPeriod = now.toISOString().slice(0, 7);
    const hireDate = now.toISOString().slice(0, 10);

    const { employee, outboxId, payload } = await this.dbService.withTenantTx(
      actor.enterpriseId,
      async (db) => {
        const snapshot = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
        const entitlement = evaluateEntitlementCeiling({
          snapshot,
          requiredModule: 'CORE_HR',
          action: 'employee:create',
          isMutation: true,
          consumesSeat: true,
          actorRole: actor.role,
          now,
        });
        if (!entitlement.allowed) {
          throw new ForbiddenException(entitlement.guidedError);
        }

        const employeeCode = body.employeeCode.trim().toUpperCase();
        const email = body.email.trim().toLowerCase();

        const [createdEmp] = await db
          .insert(employees)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: body.legalEntityId,
            departmentId: body.departmentId,
            employeeCode,
            email,
            firstName: body.firstName.trim(),
            lastName: body.lastName.trim(),
            jobTitle: body.jobTitle.trim(),
            role: body.role ?? 'EMPLOYEE',
            status: 'ACTIVE',
            hireDate,
            dependentsCount: body.dependentsCount ?? 0,
            sourceVersion: 1,
            nationalId: body.nationalId ?? `07929${String(Date.now()).slice(-7)}`,
            phone: body.phone ?? `0909${String(Date.now()).slice(-6)}`,
            bankName: body.bankName ?? 'VCB',
            bankAccountNumber: body.bankAccountNumber ?? '',
            bankBranch: body.bankBranch ?? 'CN TP.HCM',
          })
          .returning();

        const endDate =
          body.contractType === 'INDEFINITE'
            ? null
            : new Date(
                Date.UTC(
                  currentYear + (body.contractType === 'FIXED_TERM_36M' ? 3 : body.contractType === 'FIXED_TERM_12M' ? 1 : 0),
                  now.getUTCMonth() + (body.contractType === 'PROBATION' ? 2 : 0),
                  now.getUTCDate(),
                ),
              )
                .toISOString()
                .slice(0, 10);

        await db.insert(employmentContracts).values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          employeeId: createdEmp.id,
          contractNumber: `HĐLĐ-${employeeCode}-${Date.now().toString().slice(-4)}`,
          contractType: body.contractType,
          startDate: hireDate,
          endDate,
          baseSalaryVnd: body.baseSalaryVnd,
          insuranceSalaryVnd: Math.min(body.baseSalaryVnd, 46_800_000),
          taxableAllowanceVnd: 1_000_000,
          nonTaxableAllowanceVnd: 730_000,
          priorFixedTermCount: 0,
          status: 'ACTIVE',
        });

        await db.insert(leaveBalances).values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          employeeId: createdEmp.id,
          year: currentYear,
          entitledDays: '12.00',
          seniorityDays: '0.00',
          carriedOverDays: '0.00',
          usedDays: '0.00',
          pendingDays: '0.00',
        });

        await db.insert(attendanceConfirmations).values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          employeeId: createdEmp.id,
          period: currentPeriod,
          workedDays: '22.00',
          lateMinutes: 0,
          otHours: '0.00',
          approvedEarlyLateCount: 0,
          status: 'PENDING_CONFIRMATION',
        });

        const operationId = `op-${employeeCode}-${Date.now()}`;
        const outboxPayload: HrmIdentityEventPayload = {
          operationId,
          tenantSlug: actor.enterpriseSlug,
          employeeCode,
          sourceVersion: 1,
          eventType: 'EMPLOYEE_CREATED',
          email,
          firstName: createdEmp.firstName,
          lastName: createdEmp.lastName,
        };
        const [outboxRow] = await db
          .insert(ssoOutboxEvents)
          .values({
            enterpriseId: actor.enterpriseId,
            tenantSlug: actor.enterpriseSlug,
            operationId,
            employeeCode,
            sourceVersion: 1,
            eventType: 'EMPLOYEE_CREATED',
            payloadJson: outboxPayload,
            status: 'PENDING',
            attempts: 0,
          })
          .returning();

        await this.actorResolver.recordAudit(
          db,
          actor,
          'employee:create',
          'employees',
          createdEmp.id,
          { employeeCode, legalEntityId: body.legalEntityId },
          headers,
        );

        return { employee: createdEmp, outboxId: outboxRow.id, payload: outboxPayload };
      },
    );

    // Best-effort immediate push outside DB transaction (SsoOutboxWorker retries on failure)
    try {
      const hmacSecret = await this.vaultKms.getEnterpriseHmacSecret(actor.enterpriseId);
      const push = await this.ssoPort.pushIdentityEvent(payload, payload.operationId, hmacSecret);
      await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
        await db
          .update(ssoOutboxEvents)
          .set({
            attempts: 1,
            status: push.outcome === 'PROCESSED' ? 'SENT' : 'RETRYING',
            sentAt: push.outcome === 'PROCESSED' ? new Date() : null,
            nextRetryAt: push.outcome === 'PROCESSED' ? null : new Date(Date.now() + 30_000),
            lastError: push.error ?? null,
          })
          .where(eq(ssoOutboxEvents.id, outboxId));
      });
    } catch {
      // Outbox worker will pick up PENDING event automatically
    }

    return employee;
  }

  async offboardEmployee(
    actor: RequestContextActor,
    employeeId: string,
    body: { terminationReason: string; terminatedAt?: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
      if (!emp) throw new BadRequestException('Không tìm thấy nhân sự.');

      const auth = authorizeAction(actor, 'employee:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: emp.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);
      if (emp.status === 'TERMINATED') {
        throw new BadRequestException('Nhân sự này đã ở trạng thái nghỉ việc (TERMINATED).');
      }

      const nextVersion = emp.sourceVersion + 1;
      const terminatedDate = body.terminatedAt ? new Date(`${body.terminatedAt}T00:00:00Z`) : new Date();

      const [updated] = await db
        .update(employees)
        .set({
          status: 'TERMINATED',
          terminatedAt: terminatedDate,
          terminationReason: body.terminationReason,
          sourceVersion: nextVersion,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, emp.id))
        .returning();

      await db
        .update(employmentContracts)
        .set({ status: 'TERMINATED' })
        .where(and(eq(employmentContracts.employeeId, emp.id), eq(employmentContracts.status, 'ACTIVE')));

      // Emit EMPLOYEE_TERMINATED to SSO Transactional Outbox atomically
      const operationId = `op-term-${emp.employeeCode}-${Date.now()}`;
      const outboxPayload: HrmIdentityEventPayload = {
        operationId,
        tenantSlug: actor.enterpriseSlug,
        employeeCode: emp.employeeCode,
        sourceVersion: nextVersion,
        eventType: 'EMPLOYEE_TERMINATED',
        email: emp.email,
        firstName: emp.firstName,
        lastName: emp.lastName,
      };
      await db.insert(ssoOutboxEvents).values({
        enterpriseId: actor.enterpriseId,
        tenantSlug: actor.enterpriseSlug,
        operationId,
        employeeCode: emp.employeeCode,
        sourceVersion: nextVersion,
        eventType: 'EMPLOYEE_TERMINATED',
        payloadJson: outboxPayload,
        status: 'PENDING',
        attempts: 0,
      });

      await this.actorResolver.recordAudit(
        db,
        actor,
        'employee:offboard',
        'employees',
        emp.id,
        { employeeCode: emp.employeeCode, reason: body.terminationReason },
        headers,
      );

      return updated;
    });
  }

  async transferEmployee(
    actor: RequestContextActor,
    employeeId: string,
    body: { toLegalEntityId: string; toDepartmentId: string; reason: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'employee:transfer', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.toLegalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const snapshot = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
      const entitlement = evaluateEntitlementCeiling({
        snapshot,
        requiredModule: 'MULTI_ENTITY',
        action: 'employee:transfer',
        isMutation: true,
        actorRole: actor.role,
        now: new Date(),
      });
      if (!entitlement.allowed) {
        throw new ForbiddenException(entitlement.guidedError);
      }

      const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
      const [targetLe] = await db
        .select()
        .from(legalEntities)
        .where(eq(legalEntities.id, body.toLegalEntityId))
        .limit(1);
      if (!emp || !targetLe) {
        throw new BadRequestException('Không tìm thấy nhân sự hoặc Pháp nhân đích.');
      }

      const validation = validateEntityTransfer({
        employeeStatus: emp.status as 'ACTIVE' | 'TERMINATED',
        fromEnterpriseId: emp.enterpriseId,
        toEnterpriseId: targetLe.enterpriseId,
        fromLegalEntityId: emp.legalEntityId,
        toLegalEntityId: targetLe.id,
      });
      if (!validation.valid) {
        throw new BadRequestException(validation.reason);
      }

      const nextVersion = emp.sourceVersion + 1;
      const [transfer] = await db
        .insert(entityTransfers)
        .values({
          enterpriseId: actor.enterpriseId,
          employeeId: emp.id,
          fromLegalEntityId: emp.legalEntityId,
          toLegalEntityId: targetLe.id,
          effectiveDate: new Date().toISOString().slice(0, 10),
          reason: body.reason,
          approvedBy: actor.email,
        })
        .returning();

      await db
        .update(employees)
        .set({
          legalEntityId: targetLe.id,
          departmentId: body.toDepartmentId,
          sourceVersion: nextVersion,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, emp.id));

      // Write SSO Identity Update to Outbox atomically
      const operationId = `op-transfer-${emp.employeeCode}-${Date.now()}`;
      await db.insert(ssoOutboxEvents).values({
        enterpriseId: actor.enterpriseId,
        tenantSlug: actor.enterpriseSlug,
        operationId,
        employeeCode: emp.employeeCode,
        sourceVersion: nextVersion,
        eventType: 'EMPLOYEE_UPDATED',
        payloadJson: {
          operationId,
          tenantSlug: actor.enterpriseSlug,
          employeeCode: emp.employeeCode,
          sourceVersion: nextVersion,
          eventType: 'EMPLOYEE_UPDATED',
          email: emp.email,
          firstName: emp.firstName,
          lastName: emp.lastName,
        } satisfies HrmIdentityEventPayload,
        status: 'PENDING',
        attempts: 0,
      });

      await this.actorResolver.recordAudit(
        db,
        actor,
        'employee:transfer',
        'entity_transfers',
        transfer.id,
        { employeeId: emp.id, fromLegalEntityId: emp.legalEntityId, toLegalEntityId: targetLe.id },
        headers,
      );

      return transfer;
    });
  }

  async importEmployeesExcel(
    actor: RequestContextActor,
    body: { fileName: string; contentBase64: string; legalEntityId?: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const targetLegalEntityId = body.legalEntityId ?? actor.legalEntityId ?? actor.allowedLegalEntityIds[0];
    const auth = authorizeAction(actor, 'employee:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: targetLegalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    const parsed = await this.excelImporter.parseEmployeesWorkbook(Buffer.from(body.contentBase64, 'base64'));
    const createdCodes: string[] = [];
    const errors = [...parsed.errors];

    const defaultDeptId = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [dept] = await db
        .select({ id: departments.id })
        .from(departments)
        .where(eq(departments.legalEntityId, targetLegalEntityId))
        .limit(1);
      return dept?.id ?? null;
    });
    if (!defaultDeptId) {
      throw new BadRequestException('Pháp nhân chưa có phòng ban để tiếp nhận nhân sự.');
    }

    for (const row of parsed.rows) {
      try {
        await this.createEmployee(
          actor,
          {
            legalEntityId: targetLegalEntityId,
            departmentId: defaultDeptId,
            employeeCode: row.employeeCode,
            email: row.email,
            firstName: row.firstName,
            lastName: row.lastName,
            jobTitle: row.jobTitle,
            baseSalaryVnd: row.baseSalaryVnd,
            contractType: row.contractType,
            nationalId: row.nationalId,
            phone: row.phone,
            dependentsCount: row.dependentsCount,
            bankName: row.bankName,
            bankAccountNumber: row.bankAccountNumber,
          },
          headers,
        );
        createdCodes.push(row.employeeCode);
      } catch (err) {
        errors.push({
          rowNumber: row.rowNumber,
          message: `${row.employeeCode}: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
        });
      }
    }

    return {
      importedCount: createdCodes.length,
      createdCodes,
      errorCount: errors.length,
      errors,
    };
  }

  async listDocuments(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allDocs] = await Promise.all([
        db.select().from(employees),
        db.select().from(hrDocuments).orderBy(desc(hrDocuments.uploadedAt)),
      ]);

      const scopedEmps = this.scopeEmployeesByRole(actor, allEmps);
      const empMap = new Map(scopedEmps.map((e) => [e.id, e]));

      const documents = allDocs
        .filter((d) => empMap.has(d.employeeId))
        .map((d) => {
          const emp = empMap.get(d.employeeId)!;
          return {
            id: d.id,
            employeeId: d.employeeId,
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            category: d.category as HrDocumentCategory,
            fileName: d.fileName,
            mimeType: d.mimeType,
            uploadedBy: d.uploadedBy,
            uploadedAt: d.uploadedAt.toISOString(),
            algorithm: d.algorithm,
            storageBucket: d.storageBucket,
            objectKey: d.objectKey,
            kmsKeyRef: d.kmsKeyRef,
            byteLength: d.byteLength,
            sha256Short: d.sha256.slice(0, 12),
          };
        });

      const complianceAlerts = scopedEmps
        .map((emp) => {
          const empDocs = allDocs.filter((d) => d.employeeId === emp.id);
          const audit = auditEmployeeDocuments({
            employeeStatus: emp.status as 'ACTIVE' | 'TERMINATED',
            uploadedCategories: empDocs.map((d) => d.category as HrDocumentCategory),
          });
          return {
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            ...audit,
          };
        })
        .filter((x) => !x.isCompliant);

      return {
        canDownloadRaw: canDownloadRawDocument(actor.role),
        documents,
        complianceAlerts,
      };
    });
  }

  async uploadDocument(
    actor: RequestContextActor,
    body: {
      employeeId: string;
      category: HrDocumentCategory;
      fileName: string;
      mimeType: string;
      contentBase64: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db.select().from(employees).where(eq(employees.id, body.employeeId)).limit(1);
      if (!emp) {
        throw new BadRequestException('Không tìm thấy nhân sự trong Enterprise hiện tại.');
      }
      const auth = authorizeAction(actor, 'employee:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: emp.legalEntityId,
      });
      if (!auth.allowed) {
        throw new ForbiddenException(auth.guidedError);
      }

      const validation = validateHrDocumentUpload(body.fileName, body.mimeType);
      if (!validation.valid) {
        throw new BadRequestException(validation.reason);
      }

      const plainBuf = Buffer.from(body.contentBase64, 'base64');
      const binValidation = validateDocumentBinary(plainBuf, validation.extension);
      if (!binValidation.valid) {
        throw new BadRequestException(binValidation.reason);
      }

      const { key, kmsKeyRef } = await this.vaultKms.getOrCreateEnterpriseKey(actor.enterpriseId);
      const encrypted = encryptWithKey(plainBuf, key);
      const docId = randomUUID();
      const objectKey = this.objectStorage.buildDocumentObjectKey(actor.enterpriseId, emp.id, docId);
      await this.objectStorage.putEncryptedObject(objectKey, encrypted.ciphertext, {
        'enterprise-id': actor.enterpriseId,
        'employee-code': emp.employeeCode,
        sha256: encrypted.sha256,
      });

      const previewSummary = `Tệp mã hóa ${body.fileName} (${plainBuf.length} bytes · AES-256-GCM)\nLưu trữ: s3://${this.objectStorage.bucket}/${objectKey}\nKMS Key: ${kmsKeyRef}\nHồ sơ của: ${emp.lastName} ${emp.firstName} (${emp.employeeCode})\nDanh mục: ${body.category}\nSHA-256: ${encrypted.sha256.slice(0, 24)}...`;

      const [record] = await db
        .insert(hrDocuments)
        .values({
          id: docId,
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          employeeId: emp.id,
          category: body.category,
          fileName: body.fileName,
          mimeType: body.mimeType,
          uploadedBy: actor.email,
          algorithm: encrypted.algorithm,
          storageBucket: this.objectStorage.bucket,
          objectKey,
          kmsKeyRef,
          ivHex: encrypted.ivHex,
          authTagHex: encrypted.authTagHex,
          sha256: encrypted.sha256,
          byteLength: encrypted.byteLength,
          previewSummary,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'document:upload',
        'hr_documents',
        record.id,
        { employeeId: emp.id, category: body.category, fileName: body.fileName, objectKey, kmsKeyRef },
        headers,
      );

      return {
        id: record.id,
        fileName: record.fileName,
        category: record.category,
        algorithm: record.algorithm,
        storageBucket: record.storageBucket,
        objectKey: record.objectKey,
        kmsKeyRef: record.kmsKeyRef,
        byteLength: record.byteLength,
      };
    });
  }

  private async resolveAuthorizedDocument(actor: RequestContextActor, docId: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [doc] = await db.select().from(hrDocuments).where(eq(hrDocuments.id, docId)).limit(1);
      if (!doc) throw new BadRequestException('Không tìm thấy tài liệu.');

      const [ownerEmp] = await db
        .select({ departmentId: employees.departmentId })
        .from(employees)
        .where(eq(employees.id, doc.employeeId))
        .limit(1);

      const isSelf = doc.employeeId === actor.employeeId;
      if (!isSelf) {
        const scope = getRoleScope(actor.role);
        if (scope === 'SELF') {
          throw new ForbiddenException({
            code: 'FORBIDDEN_SCOPE',
            message: 'Nhân viên chỉ được xem hồ sơ của chính mình.',
            action: 'document:preview',
            routeTo: 'COMPANY_OWNER',
          });
        }
        if (scope === 'LEGAL_ENTITY' && !actor.allowedLegalEntityIds.includes(doc.legalEntityId)) {
          throw new ForbiddenException({
            code: 'FORBIDDEN_SCOPE',
            message: 'Bạn không có quyền truy cập hồ sơ thuộc Pháp nhân khác.',
            action: 'document:preview',
            routeTo: 'COMPANY_OWNER',
          });
        }
        if (scope === 'DEPARTMENT' && actor.departmentId && ownerEmp?.departmentId !== actor.departmentId) {
          throw new ForbiddenException({
            code: 'FORBIDDEN_SCOPE',
            message: 'Quản lý trực tiếp chỉ được xem hồ sơ nhân sự trong phòng ban phụ trách.',
            action: 'document:preview',
            routeTo: 'COMPANY_OWNER',
          });
        }
      }
      return doc;
    });
  }

  async previewDocument(
    actor: RequestContextActor,
    docId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const doc = await this.resolveAuthorizedDocument(actor, docId);
    const { ipAddress } = this.actorResolver.extractClientMeta(headers);
    const watermarkText = `${actor.email} · ${new Date().toISOString().slice(0, 16)} · ${ipAddress} · CONFIDENTIAL`;

    let totalPages = 1;
    let rendererMode: 'libreoffice-pdftoppm' | 'node-rasterizer' = 'node-rasterizer';
    try {
      const [ciphertext, { key }] = await Promise.all([
        this.objectStorage.getEncryptedObject(doc.objectKey),
        this.vaultKms.getKeyByRef(actor.enterpriseId, doc.kmsKeyRef),
      ]);
      const plain = decryptWithKey(ciphertext, doc.ivHex, doc.authTagHex, key);
      const inspected = await this.pageRenderer.inspectDocumentPages({
        plainBuffer: plain,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
      });
      totalPages = inspected.totalPages;
      rendererMode = inspected.rendererMode;
    } catch {
      totalPages = 1;
    }

    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'document:preview',
        'hr_documents',
        doc.id,
        { fileName: doc.fileName, objectKey: doc.objectKey, totalPages },
        headers,
      );
    });

    return {
      id: doc.id,
      fileName: doc.fileName,
      category: doc.category,
      mimeType: doc.mimeType,
      algorithm: doc.algorithm,
      storageBucket: doc.storageBucket,
      objectKey: doc.objectKey,
      kmsKeyRef: doc.kmsKeyRef,
      totalPages,
      rendererMode,
      canDownloadRaw: canDownloadRawDocument(actor.role),
      copyProtected: !canDownloadRawDocument(actor.role),
      watermarkText,
      previewSummary: doc.previewSummary,
    };
  }

  async renderDocumentPagePng(
    actor: RequestContextActor,
    docId: string,
    pageNumber: number,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const doc = await this.resolveAuthorizedDocument(actor, docId);
    const { ipAddress } = this.actorResolver.extractClientMeta(headers);
    const watermarkText = `${actor.email} · ${new Date().toISOString().slice(0, 16)} · ${ipAddress} · CONFIDENTIAL`;

    const [ciphertext, { key }] = await Promise.all([
      this.objectStorage.getEncryptedObject(doc.objectKey),
      this.vaultKms.getKeyByRef(actor.enterpriseId, doc.kmsKeyRef),
    ]);
    const plain = decryptWithKey(ciphertext, doc.ivHex, doc.authTagHex, key);

    const rendered = await this.pageRenderer.renderProtectedPage({
      plainBuffer: plain,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      pageNumber,
      watermarkText,
    });

    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'document:view_protected_page',
        'hr_documents',
        doc.id,
        { fileName: doc.fileName, pageNumber: rendered.pageNumber, rendererMode: rendered.rendererMode },
        headers,
      );
    });

    return rendered;
  }

  async downloadDocumentRaw(
    actor: RequestContextActor,
    docId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    if (!canDownloadRawDocument(actor.role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message:
          'Tài liệu được mã hóa bảo vệ chống sao chép. Nhân sự thông thường không được phép tải/copy file gốc ra ngoài.',
        action: 'document:download_raw',
        routeTo: 'COMPANY_OWNER',
      });
    }

    const doc = await this.resolveAuthorizedDocument(actor, docId);

    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'document:download_raw',
        'hr_documents',
        doc.id,
        { fileName: doc.fileName, objectKey: doc.objectKey, kmsKeyRef: doc.kmsKeyRef },
        headers,
      );
    });

    const [ciphertext, { key }] = await Promise.all([
      this.objectStorage.getEncryptedObject(doc.objectKey),
      this.vaultKms.getKeyByRef(actor.enterpriseId, doc.kmsKeyRef),
    ]);
    const plain = decryptWithKey(ciphertext, doc.ivHex, doc.authTagHex, key);
    return { doc, plain };
  }
}
