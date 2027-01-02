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
  DependentRelationship,
  EmployeeGender,
  HrDocumentCategory,
  HrmIdentityEventPayload,
  OcrDocumentType,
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
  employeeDependents,
  employees,
  employmentContracts,
  entityTransfers,
  hrDocuments,
  leaveBalances,
  legalEntities,
  payrollRuns,
  payslips,
  ssoOutboxEvents,
  statutoryPolicies,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import {
  authorizeAction,
  canViewEmployeeSensitivePii,
  getRoleScope,
} from '../../iam/domain/rbac-policy';
import { evaluateEntitlementCeiling } from '../../iam/domain/entitlement-guard';
import {
  SSO_INTEGRATION_PORT,
  type SsoIntegrationPort,
} from '../../iam/application/sso-integration.port';
import {
  evaluateContractExpiry,
  recommendNextContractType,
  validateContractRenewal,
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
import {
  IDENTITY_DOCUMENT_OCR_PORT,
  type IdentityDocumentOcrPort,
} from './identity-document-ocr.port';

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
    @Inject(IDENTITY_DOCUMENT_OCR_PORT) private readonly ocrPort: IdentityDocumentOcrPort,
  ) {}

  private scopeEmployeesByRole<T extends { id: string; legalEntityId: string; departmentId: string | null }>(
    actor: RequestContextActor,
    rows: T[],
  ): T[] {
    const scope = getRoleScope(actor.role);
    const allowedDepts = new Set<string>([
      ...(actor.allowedDepartmentIds ?? []),
      ...(actor.delegatedDepartmentIds ?? []),
      ...(actor.departmentId ? [actor.departmentId] : []),
    ]);
    const hasScopedEntityGrants = (actor.scopedGrants ?? []).some(
      (g) => g.scopeType === 'ENTERPRISE' || g.scopeType === 'LEGAL_ENTITIES',
    );

    return rows.filter((e) => {
      if (e.id === actor.employeeId) return true;
      if (actor.legalEntityId && e.legalEntityId !== actor.legalEntityId) return false;
      if (hasScopedEntityGrants && actor.allowedLegalEntityIds.includes(e.legalEntityId)) {
        return true;
      }
      if (scope === 'ENTERPRISE' || scope === 'PLATFORM') return true;
      if (scope === 'LEGAL_ENTITY') {
        return actor.allowedLegalEntityIds.includes(e.legalEntityId);
      }
      if (scope === 'DEPARTMENT') {
        return Boolean(e.departmentId && allowedDepts.has(e.departmentId));
      }
      // SELF scope (plus any delegated departments for time-bounded approval)
      if (actor.delegatedDepartmentIds && e.departmentId && actor.delegatedDepartmentIds.includes(e.departmentId)) {
        return true;
      }
      return e.id === actor.employeeId;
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

        const allowPii = canViewEmployeeSensitivePii(actor, {
          enterpriseId: actor.enterpriseId,
          legalEntityId: e.legalEntityId,
          employeeId: e.id,
        });

        return {
          ...e,
          nationalId: allowPii ? e.nationalId : `********${e.nationalId.slice(-4)}`,
          phone: allowPii ? e.phone : `******${e.phone.slice(-4)}`,
          bankAccountNumber: allowPii ? e.bankAccountNumber : '',
          fullName: `${e.lastName} ${e.firstName}`,
          legalEntityCode: le?.code ?? '',
          legalEntityName: le?.name ?? '',
          departmentName: dept?.name ?? '',
          missingDocCategories: allowPii ? compliance.missingCategories : [],
          isDocCompliant: compliance.isCompliant,
          contract:
            contract && allowPii
              ? {
                  ...contract,
                  baseSalaryVnd: contract.baseSalaryVnd,
                  insuranceSalaryVnd: contract.insuranceSalaryVnd,
                  taxableAllowanceVnd: contract.taxableAllowanceVnd,
                  nonTaxableAllowanceVnd: contract.nonTaxableAllowanceVnd,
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

      const canSeeComp = canViewEmployeeSensitivePii(actor, {
        enterpriseId: actor.enterpriseId,
        legalEntityId: emp.legalEntityId,
        employeeId: emp.id,
      });

      const [[le], deptRows, contracts, docs, dependents, transfers, balances, recentAttendance, recentApprovals, empPayslips, allRuns, recentOutbox] =
        await Promise.all([
          db.select().from(legalEntities).where(eq(legalEntities.id, emp.legalEntityId)).limit(1),
          emp.departmentId
            ? db.select().from(departments).where(eq(departments.id, emp.departmentId)).limit(1)
            : Promise.resolve([]),
          canSeeComp
            ? db
                .select()
                .from(employmentContracts)
                .where(eq(employmentContracts.employeeId, emp.id))
                .orderBy(desc(employmentContracts.startDate))
            : Promise.resolve([]),
          canSeeComp
            ? db
                .select()
                .from(hrDocuments)
                .where(eq(hrDocuments.employeeId, emp.id))
                .orderBy(desc(hrDocuments.uploadedAt))
            : Promise.resolve([]),
          canSeeComp
            ? db
                .select()
                .from(employeeDependents)
                .where(eq(employeeDependents.employeeId, emp.id))
                .orderBy(desc(employeeDependents.createdAt))
            : Promise.resolve([]),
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
          db
            .select()
            .from(ssoOutboxEvents)
            .where(eq(ssoOutboxEvents.employeeCode, emp.employeeCode))
            .orderBy(desc(ssoOutboxEvents.createdAt))
            .limit(3),
        ]);

      const runMap = new Map(allRuns.map((r) => [r.id, r]));
      const compliance = auditEmployeeDocuments({
        employeeStatus: emp.status as 'ACTIVE' | 'TERMINATED',
        uploadedCategories: docs.map((d) => d.category as HrDocumentCategory),
      });

      const latestOutbox = recentOutbox[0] ?? null;
      const ssoAccountStatus: 'LINKED' | 'SYNCING' | 'SYNC_FAILED' | 'UNLINKED' = emp.ssoSubject
        ? 'LINKED'
        : latestOutbox?.status === 'DLQ'
          ? 'SYNC_FAILED'
          : latestOutbox && (latestOutbox.status === 'PENDING' || latestOutbox.status === 'RETRYING')
            ? 'SYNCING'
            : 'UNLINKED';

      return {
        employee: {
          ...emp,
          fullName: `${emp.lastName} ${emp.firstName}`,
          nationalId: canSeeComp ? emp.nationalId : `********${emp.nationalId.slice(-4)}`,
          permanentAddress: canSeeComp ? emp.permanentAddress : null,
          dateOfBirth: canSeeComp ? emp.dateOfBirth : null,
          nationalIdIssueDate: canSeeComp ? emp.nationalIdIssueDate : null,
          nationalIdIssuePlace: canSeeComp ? emp.nationalIdIssuePlace : null,
          phone: canSeeComp ? emp.phone : `******${emp.phone.slice(-4)}`,
          bankAccountNumber: canSeeComp ? emp.bankAccountNumber : '',
          legalEntityCode: le?.code ?? '',
          legalEntityName: le?.name ?? '',
          departmentName: deptRows[0]?.name ?? '',
          ssoAccountStatus,
          lastSsoSyncAt: latestOutbox?.sentAt?.toISOString() ?? null,
          lastSsoSyncError: latestOutbox?.lastError ?? null,
        },
        canSeeSensitivePii: canSeeComp,
        canDownloadRaw: canDownloadRawDocument(actor.role),
        compliance,
        dependents: dependents.map((dep) => ({
          ...dep,
          createdAt: dep.createdAt.toISOString(),
          updatedAt: dep.updatedAt.toISOString(),
        })),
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
      insuranceSalaryVnd?: number;
      taxableAllowanceVnd?: number;
      nonTaxableAllowanceVnd?: number;
      contractType: ContractType;
      nationalId: string;
      dateOfBirth?: string | null;
      gender?: EmployeeGender | null;
      permanentAddress?: string | null;
      nationalIdIssueDate?: string | null;
      nationalIdIssuePlace?: string | null;
      phone: string;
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

    const requestedRole = body.role ?? 'EMPLOYEE';
    if (
      (requestedRole === 'TENANT_ADMIN' || requestedRole === 'PLATFORM_ADMIN') &&
      !actor.isCompanyOwner &&
      actor.role !== 'PLATFORM_ADMIN'
    ) {
      throw new ForbiddenException(
        'Chỉ Chủ doanh nghiệp (Company Owner) mới có quyền tạo tài khoản Quản trị toàn Enterprise.',
      );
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

        // Read Enterprise's active effective-dated statutory policy for BHXH/BHYT salary cap (zero hardcoded cap)
        const [activePolicy] = await db
          .select({ baseSalaryCapVnd: statutoryPolicies.baseSalaryCapVnd })
          .from(statutoryPolicies)
          .orderBy(desc(statutoryPolicies.effectiveFrom))
          .limit(1);
        const bhxhCapVnd = activePolicy?.baseSalaryCapVnd ?? body.baseSalaryVnd;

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
            nationalId: body.nationalId.trim(),
            dateOfBirth: body.dateOfBirth ?? null,
            gender: body.gender ?? null,
            permanentAddress: body.permanentAddress?.trim() || null,
            nationalIdIssueDate: body.nationalIdIssueDate ?? null,
            nationalIdIssuePlace: body.nationalIdIssuePlace?.trim() || null,
            phone: body.phone.trim(),
            bankName: body.bankName ?? 'VCB',
            bankAccountNumber: body.bankAccountNumber?.trim() ?? '',
            bankBranch: body.bankBranch?.trim() ?? '',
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
          insuranceSalaryVnd:
            typeof body.insuranceSalaryVnd === 'number'
              ? body.insuranceSalaryVnd
              : Math.min(body.baseSalaryVnd, bhxhCapVnd),
          taxableAllowanceVnd: body.taxableAllowanceVnd ?? 0,
          nonTaxableAllowanceVnd: body.nonTaxableAllowanceVnd ?? 0,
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
          workedDays: '0.00',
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

        const [targetDept] = await db
          .select()
          .from(departments)
          .where(eq(departments.id, body.toDepartmentId))
          .limit(1);
        if (!targetDept || targetDept.legalEntityId !== targetLe.id) {
          throw new BadRequestException('Phòng ban đích phải thuộc cùng Pháp nhân đích.');
        }

        const sourceAuth = authorizeAction(actor, 'employee:transfer', {
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
        });
        if (!sourceAuth.allowed) {
          throw new ForbiddenException(sourceAuth.guidedError);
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

      // Keep ACTIVE employment contracts and leave balances aligned with the destination legal entity
      // so the transferred employee is NEVER silently skipped by monthly payroll calculation.
      await db
        .update(employmentContracts)
        .set({ legalEntityId: targetLe.id })
        .where(and(eq(employmentContracts.employeeId, emp.id), eq(employmentContracts.status, 'ACTIVE')));

      await db
        .update(leaveBalances)
        .set({ legalEntityId: targetLe.id })
        .where(eq(leaveBalances.employeeId, emp.id));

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

      const scopedEmps = this.scopeEmployeesByRole(actor, allEmps).filter((e) =>
        canViewEmployeeSensitivePii(actor, {
          enterpriseId: actor.enterpriseId,
          employeeId: e.id,
          legalEntityId: e.legalEntityId,
        }),
      );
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
        const canAccessSensitive = canViewEmployeeSensitivePii(actor, {
          enterpriseId: actor.enterpriseId,
          employeeId: doc.employeeId,
          legalEntityId: doc.legalEntityId,
        });
        if (!canAccessSensitive) {
          throw new ForbiddenException({
            code: 'FORBIDDEN_SCOPE',
            message: 'Chỉ nhân sự tự xem hồ sơ của mình hoặc HR/Quản trị được phân công đúng Pháp nhân mới được mở tài liệu mã hóa.',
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

  // ============================================================================
  // Phase B: Self-Service Legal Entities, Departments, Employee Edit & Contract Renewal
  // ============================================================================

  async listLegalEntities(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [entities, allDepts, allEmps] = await Promise.all([
        db.select().from(legalEntities).orderBy(legalEntities.code),
        db.select().from(departments),
        db.select({ id: employees.id, legalEntityId: employees.legalEntityId, status: employees.status }).from(employees),
      ]);
      return entities.map((le) => ({
        ...le,
        departmentCount: allDepts.filter((d) => d.legalEntityId === le.id).length,
        activeEmployeeCount: allEmps.filter((e) => e.legalEntityId === le.id && e.status === 'ACTIVE').length,
      }));
    });
  }

  async createLegalEntity(
    actor: RequestContextActor,
    body: {
      code: string;
      name: string;
      taxCode: string;
      address?: string;
      regionCode: 'I' | 'II' | 'III' | 'IV';
      isDefault?: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'entity:manage', {
      enterpriseId: actor.enterpriseId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const existing = await db.select().from(legalEntities);
      const code = body.code.trim().toUpperCase();
      if (existing.some((e) => e.code.toUpperCase() === code)) {
        throw new BadRequestException(`Mã Pháp nhân "${code}" đã tồn tại trong Enterprise.`);
      }

      if (existing.length >= 1) {
        const snapshot = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
        const entitlement = evaluateEntitlementCeiling({
          snapshot,
          requiredModule: 'MULTI_ENTITY',
          action: 'legal_entity:create',
          isMutation: true,
          actorRole: actor.role,
          now: new Date(),
        });
        if (!entitlement.allowed) throw new ForbiddenException(entitlement.guidedError);
      }

      if (body.isDefault) {
        await db.update(legalEntities).set({ isDefault: false });
      }

      const [created] = await db
        .insert(legalEntities)
        .values({
          enterpriseId: actor.enterpriseId,
          code,
          name: body.name.trim(),
          taxCode: body.taxCode.trim(),
          address: body.address?.trim() || null,
          regionCode: body.regionCode,
          isDefault: body.isDefault ?? existing.length === 0,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'legal_entity:create',
        'legal_entities',
        created.id,
        { code: created.code, regionCode: created.regionCode },
        headers,
      );
      return created;
    });
  }

  async updateLegalEntity(
    actor: RequestContextActor,
    legalEntityId: string,
    body: {
      code?: string;
      name?: string;
      taxCode?: string;
      address?: string;
      regionCode?: 'I' | 'II' | 'III' | 'IV';
      isDefault?: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'entity:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(legalEntities)
        .where(eq(legalEntities.id, legalEntityId))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy Pháp nhân.');

      if (body.isDefault) {
        await db.update(legalEntities).set({ isDefault: false });
      }

      const [updated] = await db
        .update(legalEntities)
        .set({
          code: body.code ? body.code.trim().toUpperCase() : existing.code,
          name: body.name ? body.name.trim() : existing.name,
          taxCode: body.taxCode ? body.taxCode.trim() : existing.taxCode,
          address: body.address !== undefined ? body.address.trim() || null : existing.address,
          regionCode: body.regionCode ?? existing.regionCode,
          isDefault: body.isDefault ?? existing.isDefault,
        })
        .where(eq(legalEntities.id, legalEntityId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'legal_entity:update',
        'legal_entities',
        updated.id,
        { code: updated.code, regionCode: updated.regionCode },
        headers,
      );
      return updated;
    });
  }

  async deleteLegalEntity(
    actor: RequestContextActor,
    legalEntityId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'entity:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(legalEntities)
        .where(eq(legalEntities.id, legalEntityId))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy Pháp nhân.');

      const [empRows, deptRows] = await Promise.all([
        db.select({ id: employees.id }).from(employees).where(eq(employees.legalEntityId, legalEntityId)).limit(1),
        db.select({ id: departments.id }).from(departments).where(eq(departments.legalEntityId, legalEntityId)).limit(1),
      ]);
      if (empRows.length > 0 || deptRows.length > 0) {
        throw new BadRequestException(
          'Không thể xóa Pháp nhân đang có Phòng ban hoặc Nhân sự trực thuộc. Hãy điều chuyển nhân sự trước.',
        );
      }

      await db.delete(legalEntities).where(eq(legalEntities.id, legalEntityId));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'legal_entity:delete',
        'legal_entities',
        legalEntityId,
        { code: existing.code },
        headers,
      );
      return { deleted: true, id: legalEntityId };
    });
  }

  async listDepartments(actor: RequestContextActor, legalEntityId?: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allDepts, allEntities, allEmps] = await Promise.all([
        db.select().from(departments).orderBy(departments.code),
        db.select().from(legalEntities),
        db.select({ id: employees.id, departmentId: employees.departmentId, firstName: employees.firstName, lastName: employees.lastName, status: employees.status }).from(employees),
      ]);
      const leMap = new Map(allEntities.map((e) => [e.id, e]));
      const empMap = new Map(allEmps.map((e) => [e.id, e]));

      return allDepts
        .filter((d) => {
          if (legalEntityId && legalEntityId !== 'ALL' && d.legalEntityId !== legalEntityId) return false;
          if (actor.legalEntityId && d.legalEntityId !== actor.legalEntityId) return false;
          return actor.allowedLegalEntityIds.includes(d.legalEntityId);
        })
        .map((d) => {
          const le = leMap.get(d.legalEntityId);
          const mgr = d.managerEmployeeId ? empMap.get(d.managerEmployeeId) : undefined;
          return {
            ...d,
            legalEntityCode: le?.code ?? '',
            legalEntityName: le?.name ?? '',
            managerName: mgr ? `${mgr.lastName} ${mgr.firstName}` : null,
            employeeCount: allEmps.filter((e) => e.departmentId === d.id && e.status === 'ACTIVE').length,
          };
        });
    });
  }

  async createDepartment(
    actor: RequestContextActor,
    body: {
      legalEntityId: string;
      parentId?: string | null;
      code: string;
      name: string;
      managerEmployeeId?: string | null;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'employee:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const code = body.code.trim().toUpperCase();
      const [dup] = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.legalEntityId, body.legalEntityId), eq(departments.code, code)))
        .limit(1);
      if (dup) {
        throw new BadRequestException(`Mã phòng ban "${code}" đã tồn tại trong Pháp nhân này.`);
      }

      const [created] = await db
        .insert(departments)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          parentId: body.parentId ?? null,
          code,
          name: body.name.trim(),
          managerEmployeeId: body.managerEmployeeId ?? null,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'department:create',
        'departments',
        created.id,
        { code: created.code, legalEntityId: created.legalEntityId },
        headers,
      );
      return created;
    });
  }

  async updateDepartment(
    actor: RequestContextActor,
    departmentId: string,
    body: {
      parentId?: string | null;
      code?: string;
      name?: string;
      managerEmployeeId?: string | null;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(departments)
        .where(eq(departments.id, departmentId))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy Phòng ban.');

      const auth = authorizeAction(actor, 'employee:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: existing.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      if (body.parentId === departmentId) {
        throw new BadRequestException('Phòng ban không thể tự làm phòng ban cha của chính nó.');
      }

      const [updated] = await db
        .update(departments)
        .set({
          parentId: body.parentId !== undefined ? body.parentId : existing.parentId,
          code: body.code ? body.code.trim().toUpperCase() : existing.code,
          name: body.name ? body.name.trim() : existing.name,
          managerEmployeeId:
            body.managerEmployeeId !== undefined ? body.managerEmployeeId : existing.managerEmployeeId,
        })
        .where(eq(departments.id, departmentId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'department:update',
        'departments',
        updated.id,
        { code: updated.code, name: updated.name },
        headers,
      );
      return updated;
    });
  }

  async deleteDepartment(
    actor: RequestContextActor,
    departmentId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(departments)
        .where(eq(departments.id, departmentId))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy Phòng ban.');

      const auth = authorizeAction(actor, 'employee:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: existing.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const [empInDept] = await db
        .select({ id: employees.id })
        .from(employees)
        .where(eq(employees.departmentId, departmentId))
        .limit(1);
      if (empInDept) {
        throw new BadRequestException('Không thể xóa Phòng ban đang có nhân sự. Hãy chuyển nhân sự sang phòng ban khác trước.');
      }

      await db.delete(departments).where(eq(departments.id, departmentId));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'department:delete',
        'departments',
        departmentId,
        { code: existing.code },
        headers,
      );
      return { deleted: true, id: departmentId };
    });
  }

  async updateEmployee(
    actor: RequestContextActor,
    employeeId: string,
    body: {
      firstName?: string;
      lastName?: string;
      jobTitle?: string;
      departmentId?: string | null;
      role?: SystemRole;
      dependentsCount?: number;
      nationalId?: string;
      dateOfBirth?: string | null;
      gender?: EmployeeGender | null;
      permanentAddress?: string | null;
      nationalIdIssueDate?: string | null;
      nationalIdIssuePlace?: string | null;
      phone?: string;
      bankName?: string;
      bankAccountNumber?: string;
      bankBranch?: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const { updated, outboxId, payload } = await this.dbService.withTenantTx(
      actor.enterpriseId,
      async (db) => {
        const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
        if (!emp) throw new BadRequestException('Không tìm thấy hồ sơ nhân sự.');

        const auth = authorizeAction(actor, 'employee:write', {
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
        });
        if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

        // ADR-0005 Q13: Prevent vertical privilege escalation via employee profile edits
        const isEscalatingRole =
          body.role !== undefined &&
          body.role !== emp.role &&
          (body.role === 'TENANT_ADMIN' || body.role === 'PLATFORM_ADMIN');
        const isEditingHigherAdmin =
          (emp.role === 'TENANT_ADMIN' || emp.role === 'PLATFORM_ADMIN') &&
          body.role !== undefined &&
          body.role !== emp.role;
        if ((isEscalatingRole || isEditingHigherAdmin) && !actor.isCompanyOwner && actor.role !== 'PLATFORM_ADMIN') {
          throw new ForbiddenException(
            'Chỉ Chủ doanh nghiệp (Company Owner) mới được cấp hoặc thay đổi vai trò Quản trị toàn Enterprise.',
          );
        }

        if (body.departmentId) {
          const [dept] = await db
            .select()
            .from(departments)
            .where(eq(departments.id, body.departmentId))
            .limit(1);
          if (!dept || dept.legalEntityId !== emp.legalEntityId) {
            throw new BadRequestException('Phòng ban phải thuộc cùng Pháp nhân với nhân sự.');
          }
        }

        const nextVersion = emp.sourceVersion + 1;
        const [saved] = await db
          .update(employees)
          .set({
            firstName: body.firstName?.trim() ?? emp.firstName,
            lastName: body.lastName?.trim() ?? emp.lastName,
            jobTitle: body.jobTitle?.trim() ?? emp.jobTitle,
            departmentId: body.departmentId !== undefined ? body.departmentId : emp.departmentId,
            role: body.role ?? emp.role,
            dependentsCount: body.dependentsCount ?? emp.dependentsCount,
            nationalId: body.nationalId?.trim() ?? emp.nationalId,
            dateOfBirth: body.dateOfBirth !== undefined ? body.dateOfBirth : emp.dateOfBirth,
            gender: body.gender !== undefined ? body.gender : emp.gender,
            permanentAddress:
              body.permanentAddress !== undefined
                ? body.permanentAddress?.trim() || null
                : emp.permanentAddress,
            nationalIdIssueDate:
              body.nationalIdIssueDate !== undefined
                ? body.nationalIdIssueDate
                : emp.nationalIdIssueDate,
            nationalIdIssuePlace:
              body.nationalIdIssuePlace !== undefined
                ? body.nationalIdIssuePlace?.trim() || null
                : emp.nationalIdIssuePlace,
            phone: body.phone?.trim() ?? emp.phone,
            bankName: body.bankName ?? emp.bankName,
            bankAccountNumber:
              body.bankAccountNumber !== undefined
                ? body.bankAccountNumber.trim()
                : emp.bankAccountNumber,
            bankBranch:
              body.bankBranch !== undefined ? body.bankBranch.trim() : emp.bankBranch,
            sourceVersion: nextVersion,
            updatedAt: new Date(),
          })
          .where(eq(employees.id, emp.id))
          .returning();

        const operationId = `op-upd-${saved.employeeCode}-${Date.now()}`;
        const outboxPayload: HrmIdentityEventPayload = {
          operationId,
          tenantSlug: actor.enterpriseSlug,
          employeeCode: saved.employeeCode,
          sourceVersion: nextVersion,
          eventType: 'EMPLOYEE_UPDATED',
          email: saved.email,
          firstName: saved.firstName,
          lastName: saved.lastName,
        };
        const [outboxRow] = await db
          .insert(ssoOutboxEvents)
          .values({
            enterpriseId: actor.enterpriseId,
            tenantSlug: actor.enterpriseSlug,
            operationId,
            employeeCode: saved.employeeCode,
            sourceVersion: nextVersion,
            eventType: 'EMPLOYEE_UPDATED',
            payloadJson: outboxPayload,
            status: 'PENDING',
            attempts: 0,
          })
          .returning();

        await this.actorResolver.recordAudit(
          db,
          actor,
          'employee:update',
          'employees',
          saved.id,
          { employeeCode: saved.employeeCode, sourceVersion: nextVersion, fields: Object.keys(body) },
          headers,
        );

        return { updated: saved, outboxId: outboxRow.id, payload: outboxPayload };
      },
    );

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
      // Background outbox worker handles retry
    }

    return updated;
  }

  async renewContract(
    actor: RequestContextActor,
    employeeId: string,
    body: {
      contractNumber?: string;
      contractType: ContractType;
      startDate: string;
      endDate?: string | null;
      baseSalaryVnd: number;
      insuranceSalaryVnd?: number;
      taxableAllowanceVnd?: number;
      nonTaxableAllowanceVnd?: number;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
      if (!emp) throw new BadRequestException('Không tìm thấy nhân sự.');

      const auth = authorizeAction(actor, 'contract:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: emp.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const existingContracts = await db
        .select()
        .from(employmentContracts)
        .where(eq(employmentContracts.employeeId, emp.id))
        .orderBy(desc(employmentContracts.startDate));
      const activeContract = existingContracts.find((c) => c.status === 'ACTIVE') ?? existingContracts[0] ?? null;

      const validation = validateContractRenewal({
        employeeStatus: emp.status as 'ACTIVE' | 'TERMINATED' | 'ON_LEAVE',
        currentContractType: (activeContract?.contractType as ContractType) ?? null,
        currentPriorFixedTermCount: activeContract?.priorFixedTermCount ?? 0,
        nextContractType: body.contractType,
        startDate: body.startDate,
        endDate: body.endDate ?? null,
      });
      if (!validation.valid) {
        throw new BadRequestException(validation.reason);
      }

      const [activePolicy] = await db
        .select({ baseSalaryCapVnd: statutoryPolicies.baseSalaryCapVnd })
        .from(statutoryPolicies)
        .orderBy(desc(statutoryPolicies.effectiveFrom))
        .limit(1);
      const bhxhCapVnd = activePolicy?.baseSalaryCapVnd ?? body.baseSalaryVnd;

      if (activeContract && activeContract.status === 'ACTIVE') {
        await db
          .update(employmentContracts)
          .set({ status: 'RENEWED' })
          .where(eq(employmentContracts.id, activeContract.id));
      }

      const contractNumber =
        body.contractNumber?.trim() ||
        `HĐLĐ-${emp.employeeCode}-${body.startDate.slice(0, 7)}-${Date.now().toString().slice(-3)}`;

      const [created] = await db
        .insert(employmentContracts)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          employeeId: emp.id,
          contractNumber,
          contractType: body.contractType,
          startDate: body.startDate,
          endDate: validation.normalizedEndDate,
          baseSalaryVnd: body.baseSalaryVnd,
          insuranceSalaryVnd:
            typeof body.insuranceSalaryVnd === 'number'
              ? body.insuranceSalaryVnd
              : Math.min(body.baseSalaryVnd, bhxhCapVnd),
          taxableAllowanceVnd: body.taxableAllowanceVnd ?? activeContract?.taxableAllowanceVnd ?? 0,
          nonTaxableAllowanceVnd:
            body.nonTaxableAllowanceVnd ?? activeContract?.nonTaxableAllowanceVnd ?? 0,
          priorFixedTermCount: validation.nextPriorFixedTermCount,
          status: 'ACTIVE',
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'contract:renew',
        'employment_contracts',
        created.id,
        {
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          previousContractId: activeContract?.id ?? null,
          contractType: created.contractType,
          priorFixedTermCount: created.priorFixedTermCount,
          baseSalaryVnd: created.baseSalaryVnd,
        },
        headers,
      );

      return created;
    });
  }

  /**
   * Scans a Vietnamese CCCD or Dependent Document (Giấy khai sinh / CCCD người phụ thuộc)
   * using the Hexagonal Multi-Tier OCR Adapter (QR -> optional Vision AI -> Offline Tesseract vie+eng),
   * and optionally encrypts & stores the original scan directly into Vault KMS + RustFS S3.
   */
  async scanIdentityDocument(
    actor: RequestContextActor,
    body: {
      documentType: OcrDocumentType;
      fileName: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      contentBase64: string;
      employeeId?: string;
      saveToVault?: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const targetLegalEntityId = actor.legalEntityId ?? actor.allowedLegalEntityIds[0];
    const auth = authorizeAction(actor, 'employee:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: targetLegalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    const fileCheck = validateHrDocumentUpload(body.fileName, body.mimeType);
    if (!fileCheck.valid) {
      throw new BadRequestException(fileCheck.reason);
    }

    const imageBuffer = Buffer.from(body.contentBase64, 'base64');
    const binaryCheck = validateDocumentBinary(imageBuffer, fileCheck.extension);
    if (!binaryCheck.valid) {
      throw new BadRequestException(binaryCheck.reason);
    }

    const extracted = await this.ocrPort.scanIdentityDocument({
      imageBuffer,
      fileName: body.fileName,
      mimeType: body.mimeType,
      documentType: body.documentType,
    });

    let vaultDocument: {
      id: string;
      fileName: string;
      category: string;
      byteLength: number;
    } | null = null;

    if (body.employeeId && body.saveToVault) {
      const uploaded = await this.uploadDocument(
        actor,
        {
          employeeId: body.employeeId,
          category: body.documentType === 'DEPENDENT_DOC' ? 'DEPENDENT_DOC' : 'ID_CARD',
          fileName: body.fileName,
          mimeType: body.mimeType,
          contentBase64: body.contentBase64,
        },
        headers,
      );
      vaultDocument = {
        id: uploaded.id,
        fileName: uploaded.fileName,
        category: uploaded.category,
        byteLength: uploaded.byteLength,
      };
    }

    // Record immutable audit event (never store raw CCCD/PII values inside audit_logs)
    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'document:ocr_scan',
        'hr_documents',
        vaultDocument?.id ?? body.employeeId ?? actor.enterpriseId,
        {
          documentType: body.documentType,
          source: extracted.source,
          confidence: extracted.confidence,
          savedToVault: Boolean(vaultDocument),
          vaultDocumentId: vaultDocument?.id ?? null,
        },
        headers,
      );
    });

    return {
      extracted,
      vaultDocument,
    };
  }

  async createEmployeeDependent(
    actor: RequestContextActor,
    employeeId: string,
    body: {
      fullName: string;
      dateOfBirth?: string | null;
      gender?: EmployeeGender | null;
      relationship: DependentRelationship;
      nationalId?: string | null;
      birthCertificateNo?: string | null;
      taxCode?: string | null;
      deductionStartMonth?: string | null;
      deductionEndMonth?: string | null;
      notes?: string | null;
      documentFileName?: string;
      documentMimeType?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
      documentContentBase64?: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    // 1. If a scanned birth certificate / dependent ID file is attached, encrypt & store in Vault first
    let vaultDocumentId: string | null = null;
    if (body.documentContentBase64 && body.documentFileName && body.documentMimeType) {
      const uploaded = await this.uploadDocument(
        actor,
        {
          employeeId,
          category: 'DEPENDENT_DOC',
          fileName: body.documentFileName,
          mimeType: body.documentMimeType,
          contentBase64: body.documentContentBase64,
        },
        headers,
      );
      vaultDocumentId = uploaded.id;
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
      if (!emp) throw new BadRequestException('Không tìm thấy nhân sự.');

      const auth = authorizeAction(actor, 'employee:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: emp.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const [created] = await db
        .insert(employeeDependents)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          employeeId: emp.id,
          fullName: body.fullName.trim(),
          dateOfBirth: body.dateOfBirth ?? null,
          gender: body.gender ?? null,
          relationship: body.relationship,
          nationalId: body.nationalId?.trim() || null,
          birthCertificateNo: body.birthCertificateNo?.trim() || null,
          taxCode: body.taxCode?.trim() || null,
          deductionStartMonth: body.deductionStartMonth ?? null,
          deductionEndMonth: body.deductionEndMonth ?? null,
          vaultDocumentId,
          notes: body.notes?.trim() || null,
          createdBy: actor.email,
        })
        .returning();

      const allDeps = await db
        .select({ id: employeeDependents.id })
        .from(employeeDependents)
        .where(eq(employeeDependents.employeeId, emp.id));

      const nextCount = Math.max(emp.dependentsCount, allDeps.length);
      if (nextCount !== emp.dependentsCount) {
        await db
          .update(employees)
          .set({ dependentsCount: nextCount, updatedAt: new Date() })
          .where(eq(employees.id, emp.id));
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'employee_dependent:create',
        'employee_dependents',
        created.id,
        {
          employeeId: emp.id,
          relationship: created.relationship,
          vaultDocumentId,
          dependentsCount: nextCount,
        },
        headers,
      );

      return {
        dependent: created,
        dependentsCount: nextCount,
        vaultDocumentId,
      };
    });
  }

  async deleteEmployeeDependent(
    actor: RequestContextActor,
    employeeId: string,
    dependentId: string,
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

      const [existing] = await db
        .select()
        .from(employeeDependents)
        .where(and(eq(employeeDependents.id, dependentId), eq(employeeDependents.employeeId, emp.id)))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy hồ sơ người phụ thuộc.');

      await db.delete(employeeDependents).where(eq(employeeDependents.id, existing.id));

      const remaining = await db
        .select({ id: employeeDependents.id })
        .from(employeeDependents)
        .where(eq(employeeDependents.employeeId, emp.id));

      const nextCount = remaining.length;
      await db
        .update(employees)
        .set({ dependentsCount: nextCount, updatedAt: new Date() })
        .where(eq(employees.id, emp.id));

      await this.actorResolver.recordAudit(
        db,
        actor,
        'employee_dependent:delete',
        'employee_dependents',
        existing.id,
        { employeeId: emp.id, dependentsCount: nextCount },
        headers,
      );

      return { deleted: true, id: existing.id, dependentsCount: nextCount };
    });
  }
}
