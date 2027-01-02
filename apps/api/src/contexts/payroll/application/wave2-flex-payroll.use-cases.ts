import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, asc, desc, eq } from 'drizzle-orm';
import type {
  AccountingStandard,
  PayrollAdjustmentDirection,
  PayrollAdjustmentTaxTreatment,
  RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import {
  employees,
  employmentContracts,
  legalEntities,
  payrollAdjustments,
  payrollFormulaComponents,
  payrollRuns,
  payslips,
  salaryAdvances,
} from '../../../infrastructure/db/schema';
import { NotificationHubService } from '../../../infrastructure/notifications/notification-hub.service';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { getRoleScope } from '../../iam/domain/rbac-policy';
import {
  ALLOWED_FORMULA_FUNCTIONS,
  ALLOWED_FORMULA_VARIABLES,
  evaluateSafePayrollFormula,
  type PayrollFormulaVariables,
} from '../domain/safe-formula-engine';
import { evaluateSalaryAdvanceEligibility } from '../domain/salary-advance';
import { buildVietnamPayrollAccountingJournal } from '../domain/vn-accounting-journal';
import { VietnamExcelReportsService } from '../infrastructure/vietnam-excel-reports.service';

@Injectable()
export class Wave2FlexPayrollUseCases {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(NotificationHubService) private readonly notificationHub: NotificationHubService,
    @Inject(VietnamExcelReportsService) private readonly excelReports: VietnamExcelReportsService,
  ) {}

  private assertCanManagePayroll(
    actor: RequestContextActor,
    action: string,
    targetLegalEntityId?: string | null,
  ) {
    if (
      actor.role !== 'TENANT_ADMIN' &&
      actor.role !== 'PLATFORM_ADMIN' &&
      actor.role !== 'PAYROLL_ADMIN' &&
      !actor.isCompanyOwner
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Chỉ Kế toán tiền lương hoặc Chủ doanh nghiệp mới có quyền cấu hình công thức lương và duyệt tạm ứng.',
        action,
        routeTo: 'COMPANY_OWNER',
      });
    }
    if (
      targetLegalEntityId &&
      actor.role === 'PAYROLL_ADMIN' &&
      !actor.isCompanyOwner &&
      !actor.allowedLegalEntityIds.includes(targetLegalEntityId)
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Bạn không có quyền thao tác dữ liệu tiền lương của Pháp nhân khác.',
        action,
        routeTo: 'COMPANY_OWNER',
      });
    }
  }

  // ============================================================================
  // 1. No-code Safe AST Payroll Formula Components + Sandbox Simulator
  // ============================================================================

  async listFormulas(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rows, entities] = await Promise.all([
        db
          .select()
          .from(payrollFormulaComponents)
          .orderBy(desc(payrollFormulaComponents.priority), asc(payrollFormulaComponents.code)),
        db.select().from(legalEntities),
      ]);
      const leMap = new Map(entities.map((e) => [e.id, e.name]));

      return {
        allowedVariables: ALLOWED_FORMULA_VARIABLES,
        allowedFunctions: ALLOWED_FORMULA_FUNCTIONS,
        items: rows.map((r) => ({
          id: r.id,
          legalEntityId: r.legalEntityId,
          legalEntityName: r.legalEntityId ? (leMap.get(r.legalEntityId) ?? '') : 'Toàn doanh nghiệp',
          code: r.code,
          name: r.name,
          direction: r.direction,
          taxTreatment: r.taxTreatment,
          expression: r.expression,
          description: r.description,
          priority: r.priority,
          active: r.active,
          updatedAt: r.updatedAt.toISOString(),
        })),
      };
    });
  }

  simulateFormula(expression: string, vars?: Partial<PayrollFormulaVariables>) {
    const sample: PayrollFormulaVariables = {
      baseSalary: vars?.baseSalary ?? 20_000_000,
      standardWorkDays: vars?.standardWorkDays ?? 22,
      workedDays: vars?.workedDays ?? 22,
      paidLeaveDays: vars?.paidLeaveDays ?? 0,
      lateMinutes: vars?.lateMinutes ?? 0,
      otWeekdayHours: vars?.otWeekdayHours ?? 0,
      otWeekendHours: vars?.otWeekendHours ?? 0,
      otHolidayHours: vars?.otHolidayHours ?? 0,
      otNightHours: vars?.otNightHours ?? 0,
      dependentsCount: vars?.dependentsCount ?? 0,
      taxableAllowance: vars?.taxableAllowance ?? 0,
      nonTaxableAllowance: vars?.nonTaxableAllowance ?? 0,
    };
    const result = evaluateSafePayrollFormula(expression, sample);
    return { expression, variables: sample, ...result };
  }

  async createFormula(
    actor: RequestContextActor,
    body: {
      legalEntityId?: string | null;
      code: string;
      name: string;
      direction: PayrollAdjustmentDirection;
      taxTreatment: PayrollAdjustmentTaxTreatment;
      expression: string;
      description?: string;
      priority: number;
      active: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePayroll(actor, 'payroll_formula:write');
    const check = this.simulateFormula(body.expression);
    if (!check.valid) {
      throw new BadRequestException(`Công thức không hợp lệ: ${check.error}`);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [created] = await db
        .insert(payrollFormulaComponents)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId ?? null,
          code: body.code.toUpperCase(),
          name: body.name,
          direction: body.direction,
          taxTreatment: body.taxTreatment,
          expression: body.expression.trim(),
          description: body.description ?? null,
          priority: body.priority,
          active: body.active,
          createdBy: actor.email,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll_formula:create',
        'payroll_formula_components',
        created.id,
        { code: created.code, expression: created.expression },
        headers,
      );
      return created;
    });
  }

  async updateFormula(
    actor: RequestContextActor,
    id: string,
    body: Partial<{
      legalEntityId: string | null;
      code: string;
      name: string;
      direction: PayrollAdjustmentDirection;
      taxTreatment: PayrollAdjustmentTaxTreatment;
      expression: string;
      description: string;
      priority: number;
      active: boolean;
    }>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePayroll(actor, 'payroll_formula:write');
    if (body.expression !== undefined) {
      const check = this.simulateFormula(body.expression);
      if (!check.valid) {
        throw new BadRequestException(`Công thức không hợp lệ: ${check.error}`);
      }
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(payrollFormulaComponents)
        .where(eq(payrollFormulaComponents.id, id))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy thành phần công thức lương.');

      const [updated] = await db
        .update(payrollFormulaComponents)
        .set({
          legalEntityId:
            body.legalEntityId !== undefined ? body.legalEntityId : existing.legalEntityId,
          code: body.code ? body.code.toUpperCase() : existing.code,
          name: body.name ?? existing.name,
          direction: body.direction ?? existing.direction,
          taxTreatment: body.taxTreatment ?? existing.taxTreatment,
          expression: body.expression !== undefined ? body.expression.trim() : existing.expression,
          description: body.description !== undefined ? body.description : existing.description,
          priority: body.priority ?? existing.priority,
          active: body.active !== undefined ? body.active : existing.active,
          updatedAt: new Date(),
        })
        .where(eq(payrollFormulaComponents.id, id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll_formula:update',
        'payroll_formula_components',
        id,
        { code: updated.code, active: updated.active },
        headers,
      );
      return updated;
    });
  }

  async deleteFormula(
    actor: RequestContextActor,
    id: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePayroll(actor, 'payroll_formula:delete');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await db.delete(payrollFormulaComponents).where(eq(payrollFormulaComponents.id, id));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll_formula:delete',
        'payroll_formula_components',
        id,
        {},
        headers,
      );
      return { deleted: true, id };
    });
  }

  // ============================================================================
  // 2. Salary Advances (50% Accrued Cap + Auto `ADVANCE_RECOVERY` Payroll Deduction)
  // ============================================================================

  async listSalaryAdvances(actor: RequestContextActor) {
    const scope = getRoleScope(actor.role);
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth() + 1;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const dayOfMonth = now.getUTCDate();

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rows, allEmps, allContracts] = await Promise.all([
        db.select().from(salaryAdvances).orderBy(desc(salaryAdvances.createdAt)).limit(100),
        db.select().from(employees),
        db.select().from(employmentContracts).orderBy(desc(employmentContracts.startDate)),
      ]);
      const empMap = new Map(allEmps.map((e) => [e.id, e]));

      // Compute my personal eligibility right now for ESS card
      let myEligibility: {
        baseSalaryVnd: number;
        accruedSalaryVnd: number;
        maxEligibleVnd: number;
        remainingEligibleVnd: number;
        accruedCapRatioPct: number;
        periodYear: number;
        periodMonth: number;
      } | null = null;

      if (actor.employeeId) {
        const myContract = allContracts.find((c) => c.employeeId === actor.employeeId);
        const myUsed = rows
          .filter(
            (r) =>
              r.employeeId === actor.employeeId &&
              r.periodYear === year &&
              r.periodMonth === month &&
              (r.status === 'PENDING' || r.status === 'APPROVED' || r.status === 'RECOVERED'),
          )
          .reduce((s, r) => s + r.requestedAmountVnd, 0);

        const baseSalaryVnd = myContract?.baseSalaryVnd ?? 0;
        const elig = evaluateSalaryAdvanceEligibility({
          baseSalaryVnd,
          dayOfMonth,
          daysInMonth,
          accruedCapRatioPct: 50,
          alreadyApprovedOrPendingVnd: myUsed,
          requestedAmountVnd: 100_000,
        });
        myEligibility = {
          baseSalaryVnd,
          accruedSalaryVnd: elig.accruedSalaryVnd,
          maxEligibleVnd: elig.maxEligibleVnd,
          remainingEligibleVnd: elig.remainingEligibleVnd,
          accruedCapRatioPct: elig.accruedCapRatioPct,
          periodYear: year,
          periodMonth: month,
        };
      }

      const items = rows
        .filter((r) => {
          if (scope === 'SELF') return r.employeeId === actor.employeeId;
          if (scope === 'LEGAL_ENTITY' && !actor.allowedLegalEntityIds.includes(r.legalEntityId)) {
            return false;
          }
          if (scope === 'DEPARTMENT') {
            const emp = empMap.get(r.employeeId);
            return emp?.id === actor.employeeId || (actor.departmentId && emp?.departmentId === actor.departmentId);
          }
          return true;
        })
        .map((r) => {
          const emp = empMap.get(r.employeeId);
          return {
            id: r.id,
            employeeId: r.employeeId,
            employeeCode: emp?.employeeCode ?? '',
            employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
            periodYear: r.periodYear,
            periodMonth: r.periodMonth,
            requestedAmountVnd: r.requestedAmountVnd,
            maxEligibleVnd: r.maxEligibleVnd,
            accruedRatioPct: r.accruedRatioPct,
            reason: r.reason,
            status: r.status,
            decidedBy: r.decidedBy,
            decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
            rejectionReason: r.rejectionReason,
            payrollAdjustmentId: r.payrollAdjustmentId,
            createdAt: r.createdAt.toISOString(),
          };
        });

      return { myEligibility, items };
    });
  }

  async requestSalaryAdvance(
    actor: RequestContextActor,
    body: {
      requestedAmountVnd: number;
      reason: string;
      periodYear?: number;
      periodMonth?: number;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    if (!actor.employeeId) {
      throw new BadRequestException('Tài khoản của bạn chưa gắn với hồ sơ nhân viên.');
    }
    // Always derive current Vietnam date/month to prevent arbitrary future-month or locked-month cap bypass
    const vnParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .format(new Date())
      .split('-')
      .map(Number);
    const year = vnParts[0];
    const month = vnParts[1];
    const dayOfMonth = vnParts[2];
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

    const out = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      // Lock employee row FOR UPDATE to serialize concurrent salary advance requests (closes 50% cap TOCTOU bypass)
      await client.query(`SELECT id FROM employees WHERE id = $1 FOR UPDATE`, [actor.employeeId!]);
      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, actor.employeeId!))
        .limit(1);
      if (!emp) throw new BadRequestException('Không tìm thấy hồ sơ nhân viên.');

      const [lockedRun] = await db
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.legalEntityId, emp.legalEntityId),
            eq(payrollRuns.periodYear, year),
            eq(payrollRuns.periodMonth, month),
            eq(payrollRuns.status, 'LOCKED'),
          ),
        )
        .limit(1);
      if (lockedRun) {
        throw new BadRequestException(
          `Bảng lương tháng ${month}/${year} đã chốt (LOCKED), không thể tạo yêu cầu tạm ứng cho kỳ này.`,
        );
      }

      const [[contract], existingMonthAdvances, allEmps] = await Promise.all([
        db
          .select()
          .from(employmentContracts)
          .where(eq(employmentContracts.employeeId, emp.id))
          .orderBy(desc(employmentContracts.startDate))
          .limit(1),
        db
          .select()
          .from(salaryAdvances)
          .where(
            and(
              eq(salaryAdvances.employeeId, emp.id),
              eq(salaryAdvances.periodYear, year),
              eq(salaryAdvances.periodMonth, month),
            ),
          ),
        db.select({ id: employees.id, email: employees.email, role: employees.role, legalEntityId: employees.legalEntityId }).from(employees),
      ]);

      const alreadyUsed = existingMonthAdvances
        .filter((a) => a.status === 'PENDING' || a.status === 'APPROVED' || a.status === 'RECOVERED')
        .reduce((s, a) => s + a.requestedAmountVnd, 0);

      const elig = evaluateSalaryAdvanceEligibility({
        baseSalaryVnd: contract?.baseSalaryVnd ?? 0,
        dayOfMonth,
        daysInMonth,
        accruedCapRatioPct: 50,
        alreadyApprovedOrPendingVnd: alreadyUsed,
        requestedAmountVnd: body.requestedAmountVnd,
      });

      if (!elig.eligible) {
        throw new BadRequestException(elig.reason);
      }

      const [created] = await db
        .insert(salaryAdvances)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          employeeId: emp.id,
          periodYear: year,
          periodMonth: month,
          requestedAmountVnd: body.requestedAmountVnd,
          maxEligibleVnd: elig.maxEligibleVnd,
          accruedRatioPct: elig.accruedCapRatioPct,
          reason: body.reason,
          status: 'PENDING',
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'salary_advance:request',
        'salary_advances',
        created.id,
        { requestedAmountVnd: body.requestedAmountVnd, period: `${year}-${month}` },
        headers,
      );

      const approvers = allEmps.filter(
        (m) =>
          m.id !== emp.id &&
          (m.role === 'TENANT_ADMIN' ||
            (m.role === 'PAYROLL_ADMIN' && m.legalEntityId === emp.legalEntityId)),
      );
      return { created, emp, approvers };
    });

    if (out.approvers.length > 0) {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        out.approvers.map((a) => ({ employeeId: a.id, email: a.email })),
        {
          category: 'PAYROLL',
          title: `Đề nghị tạm ứng lương từ ${actor.displayName}`,
          body: `${actor.displayName} xin tạm ứng ${body.requestedAmountVnd.toLocaleString('vi-VN')}đ kỳ ${month}/${year}. Lý do: ${body.reason}`,
          actionUrl: '/payroll',
          resourceType: 'salary_advances',
          resourceId: out.created.id,
          sendEmail: true,
          broadcastWebhooks: true,
        },
      );
    }

    return out.created;
  }

  async decideSalaryAdvance(
    actor: RequestContextActor,
    advanceId: string,
    body: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePayroll(actor, 'salary_advance:decide');

    const res = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      // Lock salary advance row FOR UPDATE to prevent double-approval double-deduction TOCTOU
      await client.query(`SELECT id FROM salary_advances WHERE id = $1 FOR UPDATE`, [advanceId]);
      const [adv] = await db
        .select()
        .from(salaryAdvances)
        .where(eq(salaryAdvances.id, advanceId))
        .limit(1);
      if (!adv) throw new BadRequestException('Không tìm thấy yêu cầu tạm ứng lương.');
      this.assertCanManagePayroll(actor, 'salary_advance:decide', adv.legalEntityId);
      if (actor.employeeId && adv.employeeId === actor.employeeId && !actor.isCompanyOwner) {
        throw new ForbiddenException('Không được tự phê duyệt yêu cầu tạm ứng lương của chính mình.');
      }
      if (adv.status !== 'PENDING') {
        throw new BadRequestException(`Yêu cầu tạm ứng đã được xử lý (${adv.status}).`);
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, adv.employeeId))
        .limit(1);

      if (body.decision === 'REJECT') {
        const [rejected] = await db
          .update(salaryAdvances)
          .set({
            status: 'REJECTED',
            decidedBy: actor.email,
            decidedAt: new Date(),
            rejectionReason: body.rejectionReason ?? 'Từ chối theo chính sách tạm ứng',
            updatedAt: new Date(),
          })
          .where(and(eq(salaryAdvances.id, adv.id), eq(salaryAdvances.status, 'PENDING')))
          .returning();

        await this.actorResolver.recordAudit(
          db,
          actor,
          'salary_advance:reject',
          'salary_advances',
          adv.id,
          { reason: body.rejectionReason },
          headers,
        );
        return { updated: rejected, emp };
      }

      // Ensure target payroll period is NOT already LOCKED before creating deduction
      const [lockedRun] = await db
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.legalEntityId, adv.legalEntityId),
            eq(payrollRuns.periodYear, adv.periodYear),
            eq(payrollRuns.periodMonth, adv.periodMonth),
            eq(payrollRuns.status, 'LOCKED'),
          ),
        )
        .limit(1);
      if (lockedRun) {
        throw new BadRequestException(
          `Bảng lương T${adv.periodMonth}/${adv.periodYear} đã chốt (LOCKED), không thể duyệt tạm ứng để trừ vào kỳ này.`,
        );
      }

      // On APPROVE: automatically create a DEDUCTION (ADVANCE_RECOVERY) in `payroll_adjustments`
      // so the payroll engine NEVER forgets to recover the advance!
      const [adj] = await db
        .insert(payrollAdjustments)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: adv.legalEntityId,
          employeeId: adv.employeeId,
          periodYear: adv.periodYear,
          periodMonth: adv.periodMonth,
          adjustmentType: 'ADVANCE_RECOVERY',
          direction: 'DEDUCTION',
          taxTreatment: 'NON_TAXABLE',
          amountVnd: adv.requestedAmountVnd,
          reason: `Khấu trừ thu hồi tạm ứng lương kỳ ${adv.periodMonth}/${adv.periodYear} (ID: ${adv.id.slice(0, 8)})`,
          status: 'PENDING',
          createdBy: actor.email,
        })
        .returning();

      const [approved] = await db
        .update(salaryAdvances)
        .set({
          status: 'APPROVED',
          decidedBy: actor.email,
          decidedAt: new Date(),
          payrollAdjustmentId: adj.id,
          updatedAt: new Date(),
        })
        .where(eq(salaryAdvances.id, adv.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'salary_advance:approve',
        'salary_advances',
        adv.id,
        { amountVnd: adv.requestedAmountVnd, payrollAdjustmentId: adj.id },
        headers,
      );
      return { updated: approved, emp };
    });

    if (res.emp) {
      const ok = body.decision === 'APPROVE';
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        [{ employeeId: res.emp.id, email: res.emp.email }],
        {
          category: 'PAYROLL',
          title: ok ? 'Yêu cầu tạm ứng lương đã được phê duyệt' : 'Yêu cầu tạm ứng lương bị từ chối',
          body: ok
            ? `${actor.displayName} đã duyệt tạm ứng ${res.updated.requestedAmountVnd.toLocaleString('vi-VN')}đ (tự động khấu trừ vào kỳ lương ${res.updated.periodMonth}/${res.updated.periodYear}).`
            : `${actor.displayName} đã từ chối yêu cầu tạm ứng: ${res.updated.rejectionReason ?? ''}`,
          actionUrl: '/ess',
          resourceType: 'salary_advances',
          resourceId: res.updated.id,
          sendEmail: true,
        },
      );
    }

    return res.updated;
  }

  // ============================================================================
  // 3. Vietnam Accounting Journal Export (TT200 / TT133 Excel .xlsx)
  // ============================================================================

  async exportAccountingJournalXlsx(
    actor: RequestContextActor,
    runId: string,
    standard: AccountingStandard,
    headers?: Record<string, string | string[] | undefined>,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    this.assertCanManagePayroll(actor, 'payroll:export_accounting');

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [run] = await db
        .select()
        .from(payrollRuns)
        .where(eq(payrollRuns.id, runId))
        .limit(1);
      if (!run) throw new BadRequestException('Không tìm thấy kỳ lương.');
      this.assertCanManagePayroll(actor, 'payroll:export_accounting', run.legalEntityId);

      const [[le], runSlips] = await Promise.all([
        db.select().from(legalEntities).where(eq(legalEntities.id, run.legalEntityId)).limit(1),
        db.select().from(payslips).where(eq(payslips.payrollRunId, run.id)),
      ]);

      const totalGrossVnd = runSlips.reduce((s, p) => s + p.grossIncomeVnd, 0);
      const totalEmployeeBhxhVnd = runSlips.reduce((s, p) => s + p.employeeBhxhVnd, 0);
      const totalEmployeeBhytVnd = runSlips.reduce((s, p) => s + p.employeeBhytVnd, 0);
      const totalEmployeeBhtnVnd = runSlips.reduce((s, p) => s + p.employeeBhtnVnd, 0);
      const totalPitVnd = runSlips.reduce((s, p) => s + p.pitVnd, 0);
      const totalDeductionAdjustmentVnd = runSlips.reduce((s, p) => s + p.deductionAdjustmentVnd, 0);
      const totalNetPayVnd = runSlips.reduce((s, p) => s + p.netPayVnd, 0);
      const totalEmployerAll = runSlips.reduce((s, p) => s + p.employerInsuranceVnd, 0);

      // Compute exact Employer statutory split from each payslip's capped bases (46.8M BHXH/BHYT/KPCĐ vs 20x region min wage BHTN)
      // Employee BHTN is 1% of bhtnBase (same as employer BHTN 1%); Employer BHXH=17.5%, BHYT=3%, KPCĐ=2% share the BHXH/BHYT base (22.5% total)
      const totalEmployerBhtnVnd = Math.min(totalEmployerAll, totalEmployeeBhtnVnd);
      const employerNonBhtn = Math.max(0, totalEmployerAll - totalEmployerBhtnVnd);
      const totalEmployerBhxhVnd = Math.round((employerNonBhtn * 17.5) / 22.5);
      const totalEmployerBhytVnd = Math.round((employerNonBhtn * 3.0) / 22.5);
      const totalEmployerKpcdVnd = Math.max(
        0,
        employerNonBhtn - totalEmployerBhxhVnd - totalEmployerBhytVnd,
      );

      const journal = buildVietnamPayrollAccountingJournal(standard, {
        legalEntityName: le?.name ?? 'QHRM Enterprise',
        legalEntityTaxCode: le?.taxCode ?? '',
        periodMonth: run.periodMonth,
        periodYear: run.periodYear,
        totalGrossVnd,
        totalEmployeeBhxhVnd,
        totalEmployeeBhytVnd,
        totalEmployeeBhtnVnd,
        totalPitVnd,
        totalDeductionAdjustmentVnd,
        totalNetPayVnd,
        totalEmployerBhxhVnd,
        totalEmployerBhytVnd,
        totalEmployerBhtnVnd,
        totalEmployerKpcdVnd,
      });

      const buffer = await this.excelReports.buildAccountingJournalWorkbook(
        {
          legalEntityName: le?.name ?? 'QHRM Enterprise',
          legalEntityTaxCode: le?.taxCode ?? '',
          periodMonth: run.periodMonth,
          periodYear: run.periodYear,
        },
        journal,
      );

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:export_accounting_journal',
        'payroll_runs',
        run.id,
        { standard, linesCount: journal.lines.length, totalDebitVnd: journal.totalDebitVnd },
        headers,
      );

      const mm = String(run.periodMonth).padStart(2, '0');
      return {
        buffer,
        fileName: `ButToanLuong_${standard}_${le?.code ?? 'QHRM'}_${run.periodYear}-${mm}.xlsx`,
      };
    });
  }
}
