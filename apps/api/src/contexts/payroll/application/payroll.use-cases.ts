import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type {
  BankUncTemplate,
  PayrollCalculationMode,
  PayrollRunStatus,
  PayrollRunType,
  PayslipPasswordRule,
  RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService, type QhrmDb } from '../../../infrastructure/db/database.service';
import { EmailQueueService } from '../../../infrastructure/email/email-queue.service';
import {
  attendanceConfirmations,
  attendancePeriods,
  attendanceRecords,
  auditLogs,
  departments,
  emailDispatchLogs,
  employees,
  employmentContracts,
  enterprises,
  legalEntities,
  payrollAdjustments,
  payrollFormulaComponents,
  payrollRuns,
  payslipPasswordPolicies,
  payslips,
  salaryAdvances,
  statutoryPolicies,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { authorizeAction } from '../../iam/domain/rbac-policy';
import { evaluateEntitlementCeiling } from '../../iam/domain/entitlement-guard';
import {
  DEFAULT_VN_2025_POLICY,
  GrossToNetStrategy,
  NetToGrossStrategy,
  calculateAnnualPitSettlement,
  calculateThirteenthMonthBonus,
  transitionPayrollRunStatus,
  withRegionMinWage,
  type StatutoryPolicyConfig,
  type TaxBracket,
} from '../domain/vn-payroll-calculator';
import { evaluateSafePayrollFormula } from '../domain/safe-formula-engine';
import {
  buildPayslipEmailBrief,
  generatePasswordProtectedPayslipPdf,
  resolvePayslipPdfPassword,
  type PayslipPasswordPolicy,
} from '../domain/payslip-pdf-security';
import {
  VietnamExcelReportsService,
  type PayslipExportRow,
} from '../infrastructure/vietnam-excel-reports.service';

function mapPolicyRow(row: typeof statutoryPolicies.$inferSelect | undefined): StatutoryPolicyConfig {
  if (!row) return DEFAULT_VN_2025_POLICY;
  return {
    effectiveFrom: row.effectiveFrom,
    baseSalaryCapVnd: row.baseSalaryCapVnd,
    regionalMinWageVnd: row.regionalMinWageZone1Vnd ?? row.regionalMinWageVnd,
    regionalMinWageZone1Vnd: row.regionalMinWageZone1Vnd ?? row.regionalMinWageVnd,
    regionalMinWageZone2Vnd: row.regionalMinWageZone2Vnd ?? 4_410_000,
    regionalMinWageZone3Vnd: row.regionalMinWageZone3Vnd ?? 3_860_000,
    regionalMinWageZone4Vnd: row.regionalMinWageZone4Vnd ?? 3_450_000,
    personalDeductionVnd: row.personalDeductionVnd,
    dependentDeductionVnd: row.dependentDeductionVnd,
    employeeBhxhRate: Number(row.employeeBhxhRate),
    employeeBhytRate: Number(row.employeeBhytRate),
    employeeBhtnRate: Number(row.employeeBhtnRate),
    employerBhxhRate: Number(row.employerBhxhRate),
    employerBhytRate: Number(row.employerBhytRate),
    employerBhtnRate: Number(row.employerBhtnRate),
    employerKpcdRate: Number(row.employerKpcdRate),
    taxBrackets: row.taxBracketsJson as TaxBracket[],
  };
}

@Injectable()
export class PayrollUseCases {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(EmailQueueService) private readonly emailQueue: EmailQueueService,
    @Inject(VietnamExcelReportsService) private readonly excelReports: VietnamExcelReportsService,
  ) {}

  async listRuns(actor: RequestContextActor) {
    const auth = authorizeAction(actor, 'payroll:read', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const snapshot = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
      const entitlement = evaluateEntitlementCeiling({
        snapshot,
        requiredModule: 'PAYROLL',
        action: 'payroll:read',
        isMutation: false,
        actorRole: actor.role,
        now: new Date(),
      });
      if (!entitlement.allowed) {
        throw new ForbiddenException(entitlement.guidedError);
      }

      const [allRuns, allEntities, policyRows, pwdRows, emailRows] = await Promise.all([
        db.select().from(payrollRuns).orderBy(desc(payrollRuns.periodYear), desc(payrollRuns.periodMonth), desc(payrollRuns.createdAt)),
        db.select().from(legalEntities),
        db.select().from(statutoryPolicies).orderBy(desc(statutoryPolicies.effectiveFrom)).limit(1),
        db.select().from(payslipPasswordPolicies).limit(1),
        db
          .select()
          .from(emailDispatchLogs)
          .where(eq(emailDispatchLogs.emailType, 'PAYSLIP_PDF'))
          .orderBy(desc(emailDispatchLogs.sentAt))
          .limit(100),
      ]);

      const leMap = new Map(allEntities.map((le) => [le.id, le]));
      const runs = allRuns
        .filter(
          (r) =>
            (!actor.legalEntityId || r.legalEntityId === actor.legalEntityId) &&
            actor.allowedLegalEntityIds.includes(r.legalEntityId),
        )
        .map((r) => {
          const le = leMap.get(r.legalEntityId);
          const variancePct =
            r.previousNetVnd > 0
              ? Math.round(((r.totalNetVnd - r.previousNetVnd) / r.previousNetVnd) * 1000) / 10
              : 0;
          return {
            ...r,
            lockedAt: r.lockedAt ? r.lockedAt.toISOString() : null,
            createdAt: r.createdAt.toISOString(),
            legalEntityCode: le?.code ?? '',
            legalEntityName: le?.name ?? '',
            variancePct,
          };
        });

      const pwd = pwdRows[0];
      const passwordPolicy: PayslipPasswordPolicy = pwd
        ? {
            rule: pwd.rule as PayslipPasswordRule,
            customPrefix: pwd.customPrefix ?? undefined,
            customHint: pwd.customHint ?? undefined,
          }
        : { rule: 'CCCD' };

      return {
        runs,
        activePolicy: mapPolicyRow(policyRows[0]),
        passwordPolicy,
        payslipEmails: emailRows.map((m) => ({
          id: m.id,
          to: m.recipientEmail,
          subject: m.subject,
          bodyText: m.bodyText,
          status: m.status,
          attempts: m.attempts,
          provider: m.provider,
          attachmentFileName: m.attachmentFileName ?? undefined,
          passwordHint: m.passwordHint ?? undefined,
          sentAt: m.sentAt.toISOString(),
        })),
      };
    });
  }

  async updatePasswordPolicy(
    actor: RequestContextActor,
    body: { rule: PayslipPasswordRule; customPrefix?: string; customHint?: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'policy:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db.select().from(payslipPasswordPolicies).limit(1);
      if (existing) {
        await db
          .update(payslipPasswordPolicies)
          .set({
            rule: body.rule,
            customPrefix: body.customPrefix ?? null,
            customHint: body.customHint ?? null,
            updatedAt: new Date(),
          })
          .where(eq(payslipPasswordPolicies.id, existing.id));
      } else {
        await db.insert(payslipPasswordPolicies).values({
          enterpriseId: actor.enterpriseId,
          rule: body.rule,
          customPrefix: body.customPrefix ?? null,
          customHint: body.customHint ?? null,
        });
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:update_pdf_password_policy',
        'payslip_password_policies',
        existing?.id ?? null,
        { rule: body.rule },
        headers,
      );

      return {
        rule: body.rule,
        customPrefix: body.customPrefix,
        customHint: body.customHint,
      };
    });
  }

  async listRunPayslips(actor: RequestContextActor, runId: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).limit(1);
      if (!run) throw new BadRequestException('Không tìm thấy kỳ lương.');

      const auth = authorizeAction(actor, 'payroll:read', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: run.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const [slips, allEmps, allDepts] = await Promise.all([
        db.select().from(payslips).where(eq(payslips.payrollRunId, run.id)),
        db.select().from(employees),
        db.select().from(departments),
      ]);

      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const deptMap = new Map(allDepts.map((d) => [d.id, d]));

      return {
        run,
        payslips: slips.map((s) => {
          const emp = empMap.get(s.employeeId);
          const dept = emp?.departmentId ? deptMap.get(emp.departmentId) : undefined;
          return {
            ...s,
            workedDays: Number(s.workedDays),
            paidLeaveDays: Number(s.paidLeaveDays),
            employeeCode: emp?.employeeCode ?? '',
            employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
            jobTitle: emp?.jobTitle ?? '',
            departmentName: dept?.name ?? '',
            dependentsCount: emp?.dependentsCount ?? 0,
          };
        }),
      };
    });
  }

  async getPayslipDetail(actor: RequestContextActor, payslipId: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [slip] = await db.select().from(payslips).where(eq(payslips.id, payslipId)).limit(1);
      if (!slip) throw new BadRequestException('Không tìm thấy phiếu lương.');

      const isSelf = slip.employeeId === actor.employeeId;
      if (!isSelf) {
        const auth = authorizeAction(actor, 'payroll:read', {
          enterpriseId: actor.enterpriseId,
          legalEntityId: slip.legalEntityId,
        });
        if (!auth.allowed) throw new ForbiddenException(auth.guidedError);
      }

      const [[emp], [run], [le], deptRows] = await Promise.all([
        db.select().from(employees).where(eq(employees.id, slip.employeeId)).limit(1),
        db.select().from(payrollRuns).where(eq(payrollRuns.id, slip.payrollRunId)).limit(1),
        db.select().from(legalEntities).where(eq(legalEntities.id, slip.legalEntityId)).limit(1),
        db.select().from(departments),
      ]);
      const dept = emp?.departmentId ? deptRows.find((d) => d.id === emp.departmentId) : undefined;

      return {
        ...slip,
        workedDays: Number(slip.workedDays),
        paidLeaveDays: Number(slip.paidLeaveDays),
        employeeCode: emp?.employeeCode ?? '',
        employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
        jobTitle: emp?.jobTitle ?? '',
        departmentName: dept?.name ?? '',
        dependentsCount: emp?.dependentsCount ?? 0,
        periodYear: run?.periodYear ?? 0,
        periodMonth: run?.periodMonth ?? 0,
        runStatus: run?.status ?? 'CALCULATED',
        calculationMode: run?.calculationMode ?? 'GROSS_TO_NET',
        runType: run?.runType ?? 'MONTHLY',
        legalEntityName: le?.name ?? '',
      };
    });
  }

  async listMyPayslips(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [slips, allRuns, allEntities, [emp]] = await Promise.all([
        db.select().from(payslips).where(eq(payslips.employeeId, actor.employeeId!)),
        db.select().from(payrollRuns),
        db.select().from(legalEntities),
        db.select().from(employees).where(eq(employees.id, actor.employeeId!)).limit(1),
      ]);

      const runMap = new Map(allRuns.map((r) => [r.id, r]));
      const leMap = new Map(allEntities.map((le) => [le.id, le]));

      return slips.map((s) => {
        const run = runMap.get(s.payrollRunId);
        const le = leMap.get(s.legalEntityId);
        return {
          ...s,
          workedDays: Number(s.workedDays),
          paidLeaveDays: Number(s.paidLeaveDays),
          employeeCode: emp?.employeeCode ?? '',
          employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
          periodYear: run?.periodYear ?? 0,
          periodMonth: run?.periodMonth ?? 0,
          runStatus: run?.status ?? 'CALCULATED',
          legalEntityName: le?.name ?? '',
        };
      });
    });
  }

  async calculateRun(
    actor: RequestContextActor,
    body: {
      legalEntityId: string;
      periodYear: number;
      periodMonth: number;
      standardWorkDays?: number;
      calculationMode?: PayrollCalculationMode;
      runType?: PayrollRunType;
    },
    headers?: Record<string, string | string[] | undefined>,
    existingTxDb?: QhrmDb,
  ) {
    const auth = authorizeAction(actor, 'payroll:calculate', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed && actor.role !== 'TENANT_ADMIN') {
      throw new ForbiddenException(auth.guidedError);
    }

    const calculationMode: PayrollCalculationMode = body.calculationMode ?? 'GROSS_TO_NET';
    const runType: PayrollRunType = body.runType ?? 'MONTHLY';

    const executeInTx = async (db: QhrmDb) => {
      const snapshot = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
      const entitlement = evaluateEntitlementCeiling({
        snapshot,
        requiredModule: 'PAYROLL',
        action: 'payroll:calculate',
        isMutation: true,
        actorRole: actor.role,
        now: new Date(),
      });
      if (!entitlement.allowed) {
        throw new ForbiddenException(entitlement.guidedError);
      }

      const [existingRun] = await db
        .select()
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.legalEntityId, body.legalEntityId),
            eq(payrollRuns.periodYear, body.periodYear),
            eq(payrollRuns.periodMonth, body.periodMonth),
            eq(payrollRuns.runType, runType),
          ),
        )
        .limit(1);

      if (existingRun) {
        throw new BadRequestException(
          `Kỳ lương ${body.periodMonth}/${body.periodYear} (${runType}) cho Pháp nhân này đã tồn tại (trạng thái: ${existingRun.status}).`,
        );
      }

      // Pin Statutory Policy effective on or before the period end date (ADR-0004)
      const periodStartIso = `${body.periodYear}-${String(body.periodMonth).padStart(2, '0')}-01`;
      const periodEndIso = new Date(Date.UTC(body.periodYear, body.periodMonth, 0))
        .toISOString()
        .slice(0, 10);
      const policyCandidates = await db
        .select()
        .from(statutoryPolicies)
        .where(lte(statutoryPolicies.effectiveFrom, periodEndIso))
        .orderBy(desc(statutoryPolicies.effectiveFrom))
        .limit(1);
      const policyRow =
        policyCandidates[0] ??
        (await db.select().from(statutoryPolicies).orderBy(desc(statutoryPolicies.effectiveFrom)).limit(1))[0];
      if (!policyRow) {
        throw new BadRequestException('Enterprise chưa cấu hình Statutory Policy.');
      }

      const [targetEntity] = await db
        .select()
        .from(legalEntities)
        .where(eq(legalEntities.id, body.legalEntityId))
        .limit(1);
      if (!targetEntity) {
        throw new BadRequestException('Không tìm thấy Pháp nhân để tính lương.');
      }

      const policy = withRegionMinWage(mapPolicyRow(policyRow), targetEntity.regionCode);
      const standardWorkDays = body.standardWorkDays ?? 22;
      const periodStr = `${body.periodYear}-${String(body.periodMonth).padStart(2, '0')}`;

      // Load real attendance confirmations, daily OT totals, attendance period status, pending adjustments, and previous LOCKED run
      const [
        entityEmployees,
        allContracts,
        periodConfirmations,
        periodAttendance,
        priorRuns,
        pendingAdjustments,
        [attPeriod],
        activeFormulas,
      ] = await Promise.all([
        db
          .select()
          .from(employees)
          .where(
            and(eq(employees.legalEntityId, body.legalEntityId), eq(employees.status, 'ACTIVE')),
          ),
        db
          .select()
          .from(employmentContracts)
          .where(
            and(
              eq(employmentContracts.legalEntityId, body.legalEntityId),
              eq(employmentContracts.status, 'ACTIVE'),
            ),
          ),
        db
          .select()
          .from(attendanceConfirmations)
          .where(
            and(
              eq(attendanceConfirmations.legalEntityId, body.legalEntityId),
              eq(attendanceConfirmations.period, periodStr),
            ),
          ),
        db
          .select()
          .from(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.legalEntityId, body.legalEntityId),
              gte(attendanceRecords.workDate, periodStartIso),
              lte(attendanceRecords.workDate, periodEndIso),
            ),
          ),
        db
          .select()
          .from(payrollRuns)
          .where(and(eq(payrollRuns.legalEntityId, body.legalEntityId), eq(payrollRuns.status, 'LOCKED')))
          .orderBy(desc(payrollRuns.periodYear), desc(payrollRuns.periodMonth))
          .limit(1),
        db
          .select()
          .from(payrollAdjustments)
          .where(
            and(
              eq(payrollAdjustments.legalEntityId, body.legalEntityId),
              eq(payrollAdjustments.periodYear, body.periodYear),
              eq(payrollAdjustments.periodMonth, body.periodMonth),
              eq(payrollAdjustments.status, 'PENDING'),
            ),
          ),
        db
          .select()
          .from(attendancePeriods)
          .where(
            and(
              eq(attendancePeriods.legalEntityId, body.legalEntityId),
              eq(attendancePeriods.period, periodStr),
            ),
          )
          .limit(1),
        db
          .select()
          .from(payrollFormulaComponents)
          .where(eq(payrollFormulaComponents.active, true)),
      ]);
      const entityFormulas = activeFormulas.filter(
        (f) => !f.legalEntityId || f.legalEntityId === body.legalEntityId,
      );

      const previousLockedNet = priorRuns[0]?.totalNetVnd ?? 0;
      const confMap = new Map(periodConfirmations.map((c) => [c.employeeId, c]));
      const strategy = calculationMode === 'NET_TO_GROSS' ? new NetToGrossStrategy() : new GrossToNetStrategy();

      const runNotes = attPeriod?.status === 'CLOSED'
        ? `Vùng lương ${targetEntity.regionCode} (TTV ${policy.regionalMinWageVnd.toLocaleString('vi-VN')} ₫) · Kỳ công ${periodStr} đã CLOSED`
        : `Vùng lương ${targetEntity.regionCode} (TTV ${policy.regionalMinWageVnd.toLocaleString('vi-VN')} ₫) · Lưu ý: Kỳ công ${periodStr} chưa CLOSED`;

      const [run] = await db
        .insert(payrollRuns)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          periodYear: body.periodYear,
          periodMonth: body.periodMonth,
          standardWorkDays: attPeriod?.standardWorkDays ?? standardWorkDays,
          policyId: policyRow.id,
          policyEffectiveFrom: policyRow.effectiveFrom,
          calculationMode,
          runType,
          notes: runNotes,
          status: 'CALCULATED',
          totalGrossVnd: 0,
          totalNetVnd: 0,
          totalEmployerCostVnd: 0,
          previousNetVnd: previousLockedNet,
        })
        .returning();

      const effectiveStdDays = run.standardWorkDays;
      let totalGross = 0;
      let totalNet = 0;
      let totalEmployer = 0;
      const appliedAdjustmentIds: string[] = [];

      for (const emp of entityEmployees) {
        const contract = allContracts.find((c) => c.employeeId === emp.id);
        if (!contract) continue;

        if (runType === 'THIRTEENTH_MONTH') {
          const hireYear = Number(emp.hireDate.slice(0, 4));
          const hireMonth = Number(emp.hireDate.slice(5, 7));
          const monthsWorked =
            hireYear < body.periodYear ? 12 : hireYear === body.periodYear ? Math.max(1, 13 - hireMonth) : 0;
          const bonus = calculateThirteenthMonthBonus(
            {
              baseSalaryVnd: contract.baseSalaryVnd,
              monthsWorkedInYear: monthsWorked,
              dependentsCount: emp.dependentsCount,
            },
            policy,
          );
          totalGross += bonus.bonusGrossVnd;
          totalNet += bonus.bonusNetVnd;

          await db.insert(payslips).values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: body.legalEntityId,
            payrollRunId: run.id,
            employeeId: emp.id,
            workedDays: String(monthsWorked),
            paidLeaveDays: '0.00',
            baseSalaryVnd: contract.baseSalaryVnd,
            proratedSalaryVnd: bonus.bonusGrossVnd,
            overtimePayVnd: 0,
            taxableAllowanceVnd: 0,
            nonTaxableAllowanceVnd: 0,
            taxableAdjustmentVnd: 0,
            nonTaxableAdjustmentVnd: 0,
            deductionAdjustmentVnd: 0,
            grossIncomeVnd: bonus.bonusGrossVnd,
            employeeBhxhVnd: 0,
            employeeBhytVnd: 0,
            employeeBhtnVnd: 0,
            employerInsuranceVnd: 0,
            taxableIncomeVnd: bonus.taxableBonusVnd,
            pitVnd: bonus.pitVnd,
            netPayVnd: bonus.bonusNetVnd,
            snapshotJson: { policyEffectiveFrom: policyRow.effectiveFrom, regionCode: targetEntity.regionCode, runType, bonus },
          });
          continue;
        }

        // Monthly calculation wired to actual attendance confirmation + daily OT logs + payroll adjustments
        const conf = confMap.get(emp.id);
        const empDailyRows = periodAttendance.filter(
          (a) => a.employeeId === emp.id && a.workDate.startsWith(periodStr),
        );
        // Only fall back to confirmation summary otHours when no daily records exist (prevents 150% phantom OT double-pay on weekend/holiday OT)
        const otWeekday =
          empDailyRows.length > 0
            ? empDailyRows.reduce((s, r) => s + Number(r.otWeekdayHours), 0)
            : conf
              ? Number(conf.otHours)
              : 0;
        const otWeekend = empDailyRows.reduce((s, r) => s + Number(r.otWeekendHours), 0);
        const otHoliday = empDailyRows.reduce((s, r) => s + Number(r.otHolidayHours), 0);
        const otNight = empDailyRows.reduce((s, r) => s + Number(r.otNightHours), 0);
        const workedDays = conf ? Number(conf.workedDays) : effectiveStdDays;
        const paidLeaveDays = conf ? Number(conf.paidLeaveDays ?? 0) : 0;

        const empAdjs = pendingAdjustments.filter((a) => a.employeeId === emp.id);
        let taxableAdjustmentVnd = 0;
        let nonTaxableAdjustmentVnd = 0;
        let deductionAdjustmentVnd = 0;
        for (const adj of empAdjs) {
          appliedAdjustmentIds.push(adj.id);
          if (adj.direction === 'DEDUCTION') {
            deductionAdjustmentVnd += adj.amountVnd;
          } else if (adj.taxTreatment === 'NON_TAXABLE') {
            nonTaxableAdjustmentVnd += adj.amountVnd;
          } else {
            taxableAdjustmentVnd += adj.amountVnd;
          }
        }

        // Evaluate tenant No-code Safe AST formula components for this employee
        const lateMinutesTotal =
          empDailyRows.reduce((s, r) => s + r.lateMinutes, 0) || (conf?.lateMinutes ?? 0);
        for (const formula of entityFormulas) {
          const evalRes = evaluateSafePayrollFormula(formula.expression, {
            baseSalary: contract.baseSalaryVnd,
            standardWorkDays: effectiveStdDays,
            workedDays,
            paidLeaveDays,
            lateMinutes: lateMinutesTotal,
            otWeekdayHours: otWeekday,
            otWeekendHours: otWeekend,
            otHolidayHours: otHoliday,
            otNightHours: otNight,
            dependentsCount: emp.dependentsCount,
            taxableAllowance: contract.taxableAllowanceVnd,
            nonTaxableAllowance: contract.nonTaxableAllowanceVnd,
          });
          if (!evalRes.valid || evalRes.valueVnd <= 0) continue;
          if (formula.direction === 'DEDUCTION') {
            deductionAdjustmentVnd += evalRes.valueVnd;
          } else if (formula.taxTreatment === 'NON_TAXABLE') {
            nonTaxableAdjustmentVnd += evalRes.valueVnd;
          } else {
            taxableAdjustmentVnd += evalRes.valueVnd;
          }
        }

        const calc = strategy.calculate(
          {
            baseSalaryVnd: contract.baseSalaryVnd,
            insuranceSalaryVnd: contract.insuranceSalaryVnd,
            taxableAllowanceVnd: contract.taxableAllowanceVnd,
            nonTaxableAllowanceVnd: contract.nonTaxableAllowanceVnd,
            taxableAdjustmentVnd,
            nonTaxableAdjustmentVnd,
            deductionAdjustmentVnd,
            standardWorkDays: effectiveStdDays,
            workedDays,
            paidLeaveDays,
            otWeekdayHours: otWeekday,
            otWeekendHours: otWeekend,
            otHolidayHours: otHoliday,
            otNightHours: otNight,
            dependentsCount: emp.dependentsCount,
          },
          policy,
        );

        totalGross += calc.grossIncomeVnd;
        totalNet += calc.netPayVnd;
        totalEmployer += calc.employerInsuranceVnd;

        await db.insert(payslips).values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          payrollRunId: run.id,
          employeeId: emp.id,
          workedDays: String(workedDays),
          paidLeaveDays: String(paidLeaveDays),
          baseSalaryVnd: contract.baseSalaryVnd,
          proratedSalaryVnd: calc.proratedSalaryVnd,
          overtimePayVnd: calc.overtimePayVnd,
          taxableAllowanceVnd: contract.taxableAllowanceVnd,
          nonTaxableAllowanceVnd: contract.nonTaxableAllowanceVnd,
          taxableAdjustmentVnd: calc.taxableAdjustmentVnd,
          nonTaxableAdjustmentVnd: calc.nonTaxableAdjustmentVnd,
          deductionAdjustmentVnd: calc.deductionAdjustmentVnd,
          grossIncomeVnd: calc.grossIncomeVnd,
          employeeBhxhVnd: calc.employeeBhxhVnd,
          employeeBhytVnd: calc.employeeBhytVnd,
          employeeBhtnVnd: calc.employeeBhtnVnd,
          employerInsuranceVnd: calc.employerInsuranceVnd,
          taxableIncomeVnd: calc.taxableIncomeVnd,
          pitVnd: calc.pitVnd,
          netPayVnd: calc.netPayVnd,
          snapshotJson: {
            policyEffectiveFrom: policyRow.effectiveFrom,
            regionCode: targetEntity.regionCode,
            regionalMinWageVnd: policy.regionalMinWageVnd,
            calculationMode,
            runType,
            adjustments: empAdjs.map((a) => ({
              id: a.id,
              type: a.adjustmentType,
              direction: a.direction,
              taxTreatment: a.taxTreatment,
              amountVnd: a.amountVnd,
              reason: a.reason,
            })),
            calc,
          },
        });
      }

      for (const adjId of appliedAdjustmentIds) {
        await db
          .update(payrollAdjustments)
          .set({
            status: 'APPLIED',
            appliedPayrollRunId: run.id,
            updatedAt: new Date(),
          })
          .where(eq(payrollAdjustments.id, adjId));
      }

      const [updatedRun] = await db
        .update(payrollRuns)
        .set({
          totalGrossVnd: totalGross,
          totalNetVnd: totalNet,
          totalEmployerCostVnd: totalEmployer,
          previousNetVnd: previousLockedNet,
        })
        .where(eq(payrollRuns.id, run.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:calculate_run',
        'payroll_runs',
        run.id,
        {
          legalEntityId: body.legalEntityId,
          period: periodStr,
          calculationMode,
          runType,
          totalNetVnd: totalNet,
        },
        headers,
      );

      return updatedRun;
    };

    if (existingTxDb) {
      return executeInTx(existingTxDb);
    }
    return this.dbService.withTenantTx(actor.enterpriseId, executeInTx);
  }

  async getAnnualTaxSettlementPreview(actor: RequestContextActor, year: number) {
    const auth = authorizeAction(actor, 'payroll:read', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allRuns, allEmps, [policyRow]] = await Promise.all([
        db.select().from(payrollRuns).where(eq(payrollRuns.periodYear, year)),
        db.select().from(employees),
        db.select().from(statutoryPolicies).orderBy(desc(statutoryPolicies.effectiveFrom)).limit(1),
      ]);
      const policy = mapPolicyRow(policyRow);
      // Only include finalized/locked payroll runs for statutory annual PIT settlement
      const validRunIdsList = allRuns
        .filter(
          (r) =>
            r.status === 'LOCKED' &&
            (!actor.legalEntityId || r.legalEntityId === actor.legalEntityId) &&
            actor.allowedLegalEntityIds.includes(r.legalEntityId),
        )
        .map((r) => r.id);
      const allSlips =
        validRunIdsList.length > 0
          ? await db.select().from(payslips).where(inArray(payslips.payrollRunId, validRunIdsList))
          : [];
      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const grouped = new Map<string, { assessable: number; ins: number; pit: number; months: number }>();

      for (const s of allSlips) {
        const curr = grouped.get(s.employeeId) ?? { assessable: 0, ins: 0, pit: 0, months: 0 };
        const taxExemptOt = Number((s.snapshotJson as Record<string, unknown> | null)?.taxExemptOvertimePremiumVnd ?? 0);
        curr.assessable += Math.max(
          0,
          s.grossIncomeVnd - s.nonTaxableAllowanceVnd - s.nonTaxableAdjustmentVnd - taxExemptOt,
        );
        curr.ins += s.employeeBhxhVnd + s.employeeBhytVnd + s.employeeBhtnVnd;
        curr.pit += s.pitVnd;
        curr.months += 1;
        grouped.set(s.employeeId, curr);
      }

      const settlements = Array.from(grouped.entries()).map(([empId, agg]) => {
        const emp = empMap.get(empId);
        const res = calculateAnnualPitSettlement(
          {
            totalAnnualAssessableIncomeVnd: agg.assessable,
            totalAnnualInsuranceVnd: agg.ins,
            dependentMonths: (emp?.dependentsCount ?? 0) * 12,
            totalPitWithheldVnd: agg.pit,
          },
          policy,
        );
        return {
          employeeId: empId,
          employeeCode: emp?.employeeCode ?? '',
          employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
          monthsCounted: agg.months,
          ...res,
        };
      });

      return { year, policyEffectiveFrom: policy.effectiveFrom, settlements };
    });
  }

  async transitionRun(
    actor: RequestContextActor,
    runId: string,
    targetStatus: PayrollRunStatus,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).limit(1);
      if (!run) throw new BadRequestException('Không tìm thấy kỳ lương.');

      const permMap: Record<
        PayrollRunStatus,
        'payroll:calculate' | 'payroll:review' | 'payroll:approve' | 'payroll:lock'
      > = {
        DRAFT: 'payroll:calculate',
        CALCULATED: 'payroll:calculate',
        REVIEWED: 'payroll:review',
        APPROVED: 'payroll:approve',
        LOCKED: 'payroll:lock',
      };
      const auth = authorizeAction(actor, permMap[targetStatus], {
        enterpriseId: actor.enterpriseId,
        legalEntityId: run.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const decision = transitionPayrollRunStatus(run.status as PayrollRunStatus, targetStatus);
      if (!decision.allowed) throw new BadRequestException(decision.reason);

      // ADR-0005 Q6: Configurable 4-Eyes Payroll Lock (Maker != Checker) per Enterprise
      if (decision.nextStatus === 'LOCKED') {
        const [entPolicy] = await db
          .select({ payrollFourEyesEnabled: enterprises.payrollFourEyesEnabled })
          .from(enterprises)
          .where(eq(enterprises.id, actor.enterpriseId))
          .limit(1);
        if (entPolicy?.payrollFourEyesEnabled) {
          const [calcAudit] = await db
            .select({ actorEmail: auditLogs.actorEmail })
            .from(auditLogs)
            .where(
              and(
                eq(auditLogs.resourceType, 'payroll_runs'),
                eq(auditLogs.resourceId, run.id),
                eq(auditLogs.action, 'payroll:calculate_run'),
              ),
            )
            .orderBy(desc(auditLogs.createdAt))
            .limit(1);
          if (calcAudit && calcAudit.actorEmail.toLowerCase() === actor.email.toLowerCase()) {
            throw new ForbiddenException(
              'Chính sách 4-Eyes đang bật: Người khóa bảng lương phải khác người lập/tính bảng lương.',
            );
          }
        }
      }

      const [updated] = await db
        .update(payrollRuns)
        .set({
          status: decision.nextStatus,
          lockedAt: decision.nextStatus === 'LOCKED' ? new Date() : run.lockedAt,
        })
        .where(eq(payrollRuns.id, run.id))
        .returning();

      // When a payroll run is LOCKED, mark any recovered salary advances as RECOVERED
      if (decision.nextStatus === 'LOCKED') {
        const appliedAdjs = await db
          .select({ id: payrollAdjustments.id })
          .from(payrollAdjustments)
          .where(eq(payrollAdjustments.appliedPayrollRunId, run.id));
        const adjIds = appliedAdjs.map((a) => a.id);
        if (adjIds.length > 0) {
          await db
            .update(salaryAdvances)
            .set({ status: 'RECOVERED', updatedAt: new Date() })
            .where(inArray(salaryAdvances.payrollAdjustmentId, adjIds));
        }
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:transition_run',
        'payroll_runs',
        run.id,
        { from: run.status, to: decision.nextStatus },
        headers,
      );
      return updated;
    });
  }

  async sendPayslipEmails(
    actor: RequestContextActor,
    runId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const queued = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).limit(1);
      if (!run) throw new BadRequestException('Không tìm thấy kỳ lương.');

      const auth = authorizeAction(actor, 'payroll:calculate', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: run.legalEntityId,
      });
      if (!auth.allowed && actor.role !== 'TENANT_ADMIN' && !actor.isCompanyOwner) {
        throw new ForbiddenException(auth.guidedError);
      }
      if (run.status === 'DRAFT') {
        throw new BadRequestException('Không thể gửi phiếu lương khi bảng lương đang ở trạng thái Nháp (DRAFT).');
      }

      const [slips, allEmps, allEntities, pwdRows] = await Promise.all([
        db.select().from(payslips).where(eq(payslips.payrollRunId, run.id)),
        db.select().from(employees),
        db.select().from(legalEntities),
        db.select().from(payslipPasswordPolicies).limit(1),
      ]);

      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const le = allEntities.find((x) => x.id === run.legalEntityId);
      const pwd = pwdRows[0];
      const policy: PayslipPasswordPolicy = pwd
        ? {
            rule: pwd.rule as PayslipPasswordRule,
            customPrefix: pwd.customPrefix ?? undefined,
            customHint: pwd.customHint ?? undefined,
          }
        : { rule: 'CCCD' };

      const now = new Date();
      const jobs: Array<{
        dispatchLogId: string;
        idempotencyKey: string;
        recipientEmail: string;
        subject: string;
        bodyText: string;
        payslipId: string;
        attachmentFileName: string;
      }> = [];

      for (const slip of slips) {
        const emp = empMap.get(slip.employeeId);
        if (!emp) continue;
        const email = buildPayslipEmailBrief({
          employee: {
            employeeCode: emp.employeeCode,
            fullName: `${emp.lastName} ${emp.firstName}`,
            email: emp.email,
            nationalId: emp.nationalId,
            phone: emp.phone,
          },
          legalEntityName: le?.name ?? 'QHRM',
          periodMonth: run.periodMonth,
          periodYear: run.periodYear,
          policy,
        });

        // Strict idempotency key per run+employee+minute window to prevent accidental double-clicks
        const idempotencyKey = `payslip:${actor.enterpriseId}:${run.id}:${emp.id}:${Math.floor(Date.now() / 60_000)}`;

        const [logRow] = await db
          .insert(emailDispatchLogs)
          .values({
            enterpriseId: actor.enterpriseId,
            employeeId: emp.id,
            emailType: 'PAYSLIP_PDF',
            idempotencyKey,
            status: 'QUEUED',
            attempts: 0,
            provider: this.emailQueue.getProviderName(),
            recipientEmail: email.to,
            subject: email.subject,
            bodyText: email.bodyText,
            attachmentFileName: email.attachmentFileName,
            passwordHint: email.passwordHint,
            sentAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();

        if (!logRow) continue; // Duplicate within idempotency window -> safely skipped!

        jobs.push({
          dispatchLogId: logRow.id,
          idempotencyKey,
          recipientEmail: email.to,
          subject: email.subject,
          bodyText: email.bodyText,
          payslipId: slip.id,
          attachmentFileName: email.attachmentFileName,
        });
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:send_payslip_emails',
        'payroll_runs',
        run.id,
        { queuedCount: jobs.length, passwordRule: policy.rule },
        headers,
      );

      return { jobs, passwordRule: policy.rule, dispatchedAt: now.toISOString() };
    });

    for (const j of queued.jobs) {
      await this.emailQueue.enqueue({
        enterpriseId: actor.enterpriseId,
        dispatchLogId: j.dispatchLogId,
        idempotencyKey: j.idempotencyKey,
        emailType: 'PAYSLIP_PDF',
        recipientEmail: j.recipientEmail,
        subject: j.subject,
        bodyText: j.bodyText,
        payslipId: j.payslipId,
        attachmentFileName: j.attachmentFileName,
      });
    }

    return {
      sentCount: queued.jobs.length,
      queuedCount: queued.jobs.length,
      queueMode: this.emailQueue.isRedisBacked() ? 'bullmq' : 'async-fallback',
      passwordRule: queued.passwordRule,
      dispatchedAt: queued.dispatchedAt,
    };
  }

  async generatePayslipPdfBuffer(
    actor: RequestContextActor,
    payslipId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const data = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [slip] = await db.select().from(payslips).where(eq(payslips.id, payslipId)).limit(1);
      if (!slip) return null;

      const isSelf = slip.employeeId === actor.employeeId;
      if (!isSelf) {
        const auth = authorizeAction(actor, 'payroll:read', {
          enterpriseId: actor.enterpriseId,
          legalEntityId: slip.legalEntityId,
        });
        if (!auth.allowed) {
          throw new ForbiddenException({
            code: 'FORBIDDEN_SCOPE',
            message: 'Bạn chỉ được tải phiếu lương cá nhân hoặc thuộc Pháp nhân được phân công.',
            action: 'payslip:download_pdf',
            routeTo: 'COMPANY_OWNER',
          });
        }
      }

      const [[emp], [run], [le], pwdRows] = await Promise.all([
        db.select().from(employees).where(eq(employees.id, slip.employeeId)).limit(1),
        db.select().from(payrollRuns).where(eq(payrollRuns.id, slip.payrollRunId)).limit(1),
        db.select().from(legalEntities).where(eq(legalEntities.id, slip.legalEntityId)).limit(1),
        db.select().from(payslipPasswordPolicies).limit(1),
      ]);

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payslip:download_pdf',
        'payslips',
        slip.id,
        {},
        headers,
      );

      const pwd = pwdRows[0];
      const policy: PayslipPasswordPolicy = pwd
        ? {
            rule: pwd.rule as PayslipPasswordRule,
            customPrefix: pwd.customPrefix ?? undefined,
            customHint: pwd.customHint ?? undefined,
          }
        : { rule: 'CCCD' };

      return { slip, emp, run, le, policy };
    });

    if (!data || !data.emp || !data.run) {
      throw new BadRequestException('Không tìm thấy phiếu lương.');
    }

    const { password } = resolvePayslipPdfPassword(
      {
        employeeCode: data.emp.employeeCode,
        fullName: `${data.emp.lastName} ${data.emp.firstName}`,
        email: data.emp.email,
        nationalId: data.emp.nationalId,
        phone: data.emp.phone,
      },
      data.policy,
    );

    const pdfBuffer = await generatePasswordProtectedPayslipPdf({
      employeeCode: data.emp.employeeCode,
      employeeName: `${data.emp.lastName} ${data.emp.firstName}`,
      legalEntityName: data.le?.name ?? 'QHRM',
      periodLabel: `${String(data.run.periodMonth).padStart(2, '0')}/${data.run.periodYear}`,
      workedDays: Number(data.slip.workedDays),
      paidLeaveDays: Number(data.slip.paidLeaveDays),
      baseSalaryVnd: data.slip.baseSalaryVnd,
      overtimePayVnd: data.slip.overtimePayVnd,
      taxableAllowanceVnd: data.slip.taxableAllowanceVnd,
      nonTaxableAllowanceVnd: data.slip.nonTaxableAllowanceVnd,
      taxableAdjustmentVnd: data.slip.taxableAdjustmentVnd,
      nonTaxableAdjustmentVnd: data.slip.nonTaxableAdjustmentVnd,
      deductionAdjustmentVnd: data.slip.deductionAdjustmentVnd,
      grossIncomeVnd: data.slip.grossIncomeVnd,
      employeeBhxhVnd: data.slip.employeeBhxhVnd,
      employeeBhytVnd: data.slip.employeeBhytVnd,
      employeeBhtnVnd: data.slip.employeeBhtnVnd,
      employeeInsuranceVnd:
        data.slip.employeeBhxhVnd + data.slip.employeeBhytVnd + data.slip.employeeBhtnVnd,
      taxableIncomeVnd: data.slip.taxableIncomeVnd,
      pitVnd: data.slip.pitVnd,
      netPayVnd: data.slip.netPayVnd,
      userPassword: password,
    });

    const fileName = `PhieuLuong_${data.emp.employeeCode}_${data.run.periodYear}-${String(data.run.periodMonth).padStart(2, '0')}.pdf`;
    return { pdfBuffer, fileName };
  }

  private async loadExportRows(actor: RequestContextActor, runId: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).limit(1);
      if (!run) throw new BadRequestException('Không tìm thấy kỳ lương.');

      const auth = authorizeAction(actor, 'payroll:read', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: run.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const [[le], slips, allEmps, allDepts, allContracts, [policyRow]] = await Promise.all([
        db.select().from(legalEntities).where(eq(legalEntities.id, run.legalEntityId)).limit(1),
        db.select().from(payslips).where(eq(payslips.payrollRunId, run.id)),
        db.select().from(employees),
        db.select().from(departments),
        db.select().from(employmentContracts),
        db.select().from(statutoryPolicies).where(eq(statutoryPolicies.id, run.policyId)).limit(1),
      ]);

      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const deptMap = new Map(allDepts.map((d) => [d.id, d]));
      const policyCap = policyRow?.baseSalaryCapVnd ?? DEFAULT_VN_2025_POLICY.baseSalaryCapVnd;

      const rows: PayslipExportRow[] = slips.map((s) => {
        const emp = empMap.get(s.employeeId);
        const dept = emp?.departmentId ? deptMap.get(emp.departmentId) : undefined;
        const contract = allContracts.find((c) => c.employeeId === s.employeeId && c.status === 'ACTIVE');
        return {
          employeeCode: emp?.employeeCode ?? '',
          employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
          nationalId: emp?.nationalId ?? '',
          jobTitle: emp?.jobTitle ?? '',
          departmentName: dept?.name ?? '',
          bankName: emp?.bankName ?? 'VCB',
          bankAccountNumber: emp?.bankAccountNumber ?? '',
          bankBranch: emp?.bankBranch ?? '',
          baseSalaryVnd: s.baseSalaryVnd,
          insuranceSalaryVnd: contract?.insuranceSalaryVnd ?? Math.min(s.baseSalaryVnd, policyCap),
          grossIncomeVnd: s.grossIncomeVnd,
          nonTaxableAllowanceVnd: s.nonTaxableAllowanceVnd,
          employeeBhxhVnd: s.employeeBhxhVnd,
          employeeBhytVnd: s.employeeBhytVnd,
          employeeBhtnVnd: s.employeeBhtnVnd,
          employerInsuranceVnd: s.employerInsuranceVnd,
          taxableIncomeVnd: s.taxableIncomeVnd,
          dependentsCount: emp?.dependentsCount ?? 0,
          pitVnd: s.pitVnd,
          netPayVnd: s.netPayVnd,
        };
      });

      return {
        run,
        meta: {
          legalEntityName: le?.name ?? 'QHRM',
          legalEntityTaxCode: le?.taxCode ?? '',
          periodMonth: run.periodMonth,
          periodYear: run.periodYear,
        },
        rows,
      };
    });
  }

  async exportBankUncExcel(
    actor: RequestContextActor,
    runId: string,
    bank: BankUncTemplate,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const { run, meta, rows } = await this.loadExportRows(actor, runId);
    const buffer = await this.excelReports.buildBankUncWorkbook(bank, meta, rows);
    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:export_bank_unc',
        'payroll_runs',
        run.id,
        { bank, rowCount: rows.length },
        headers,
      );
    });
    const mm = String(run.periodMonth).padStart(2, '0');
    return { buffer, fileName: `UNC_${bank}_${run.periodYear}-${mm}.xlsx` };
  }

  async exportBhxhD02LtExcel(
    actor: RequestContextActor,
    runId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const { run, meta, rows } = await this.loadExportRows(actor, runId);
    const buffer = await this.excelReports.buildBhxhD02LtWorkbook(meta, rows);
    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:export_bhxh_d02lt',
        'payroll_runs',
        run.id,
        { rowCount: rows.length },
        headers,
      );
    });
    const mm = String(run.periodMonth).padStart(2, '0');
    return { buffer, fileName: `BHXH_D02-LT_${run.periodYear}-${mm}.xlsx` };
  }

  async exportPit05KkExcel(
    actor: RequestContextActor,
    runId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const { run, meta, rows } = await this.loadExportRows(actor, runId);
    const buffer = await this.excelReports.buildPit05KkWorkbook(meta, rows);
    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:export_pit_05kk',
        'payroll_runs',
        run.id,
        { rowCount: rows.length },
        headers,
      );
    });
    const mm = String(run.periodMonth).padStart(2, '0');
    return { buffer, fileName: `TNCN_05KK_${run.periodYear}-${mm}.xlsx` };
  }

  // ============================================================================
  // Phase B: Statutory Policy CRUD (4 Wage Zones), Payroll Adjustments & Recalculate
  // ============================================================================

  async listStatutoryPolicies(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rows, lockedRuns] = await Promise.all([
        db.select().from(statutoryPolicies).orderBy(desc(statutoryPolicies.effectiveFrom)),
        db
          .select({ policyId: payrollRuns.policyId })
          .from(payrollRuns)
          .where(eq(payrollRuns.status, 'LOCKED')),
      ]);
      const lockedPolicyIds = new Set(lockedRuns.map((r) => r.policyId));
      return rows.map((r) => ({
        id: r.id,
        effectiveFrom: r.effectiveFrom,
        baseSalaryCapVnd: r.baseSalaryCapVnd,
        regionalMinWageVnd: r.regionalMinWageZone1Vnd ?? r.regionalMinWageVnd,
        regionalMinWageZone1Vnd: r.regionalMinWageZone1Vnd ?? r.regionalMinWageVnd,
        regionalMinWageZone2Vnd: r.regionalMinWageZone2Vnd ?? 4_410_000,
        regionalMinWageZone3Vnd: r.regionalMinWageZone3Vnd ?? 3_860_000,
        regionalMinWageZone4Vnd: r.regionalMinWageZone4Vnd ?? 3_450_000,
        personalDeductionVnd: r.personalDeductionVnd,
        dependentDeductionVnd: r.dependentDeductionVnd,
        employeeBhxhRate: Number(r.employeeBhxhRate),
        employeeBhytRate: Number(r.employeeBhytRate),
        employeeBhtnRate: Number(r.employeeBhtnRate),
        employerBhxhRate: Number(r.employerBhxhRate),
        employerBhytRate: Number(r.employerBhytRate),
        employerBhtnRate: Number(r.employerBhtnRate),
        employerKpcdRate: Number(r.employerKpcdRate),
        taxBrackets: r.taxBracketsJson as TaxBracket[],
        notes: r.notes,
        isLockedByRun: lockedPolicyIds.has(r.id),
      }));
    });
  }

  async createStatutoryPolicy(
    actor: RequestContextActor,
    body: {
      effectiveFrom: string;
      baseSalaryCapVnd: number;
      regionalMinWageZone1Vnd: number;
      regionalMinWageZone2Vnd: number;
      regionalMinWageZone3Vnd: number;
      regionalMinWageZone4Vnd: number;
      personalDeductionVnd: number;
      dependentDeductionVnd: number;
      employeeBhxhRate: number;
      employeeBhytRate: number;
      employeeBhtnRate: number;
      employerBhxhRate: number;
      employerBhytRate: number;
      employerBhtnRate: number;
      employerKpcdRate: number;
      taxBrackets?: TaxBracket[];
      notes?: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'policy:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [created] = await db
        .insert(statutoryPolicies)
        .values({
          enterpriseId: actor.enterpriseId,
          effectiveFrom: body.effectiveFrom,
          baseSalaryCapVnd: body.baseSalaryCapVnd,
          regionalMinWageVnd: body.regionalMinWageZone1Vnd,
          regionalMinWageZone1Vnd: body.regionalMinWageZone1Vnd,
          regionalMinWageZone2Vnd: body.regionalMinWageZone2Vnd,
          regionalMinWageZone3Vnd: body.regionalMinWageZone3Vnd,
          regionalMinWageZone4Vnd: body.regionalMinWageZone4Vnd,
          personalDeductionVnd: body.personalDeductionVnd,
          dependentDeductionVnd: body.dependentDeductionVnd,
          employeeBhxhRate: body.employeeBhxhRate.toFixed(4),
          employeeBhytRate: body.employeeBhytRate.toFixed(4),
          employeeBhtnRate: body.employeeBhtnRate.toFixed(4),
          employerBhxhRate: body.employerBhxhRate.toFixed(4),
          employerBhytRate: body.employerBhytRate.toFixed(4),
          employerBhtnRate: body.employerBhtnRate.toFixed(4),
          employerKpcdRate: body.employerKpcdRate.toFixed(4),
          taxBracketsJson: body.taxBrackets ?? DEFAULT_VN_2025_POLICY.taxBrackets,
          notes: body.notes?.trim() || null,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'statutory_policy:create',
        'statutory_policies',
        created.id,
        { effectiveFrom: created.effectiveFrom, baseSalaryCapVnd: created.baseSalaryCapVnd },
        headers,
      );
      return created;
    });
  }

  async updateStatutoryPolicy(
    actor: RequestContextActor,
    policyId: string,
    body: Partial<{
      effectiveFrom: string;
      baseSalaryCapVnd: number;
      regionalMinWageZone1Vnd: number;
      regionalMinWageZone2Vnd: number;
      regionalMinWageZone3Vnd: number;
      regionalMinWageZone4Vnd: number;
      personalDeductionVnd: number;
      dependentDeductionVnd: number;
      employeeBhxhRate: number;
      employeeBhytRate: number;
      employeeBhtnRate: number;
      employerBhxhRate: number;
      employerBhytRate: number;
      employerBhtnRate: number;
      employerKpcdRate: number;
      taxBrackets: TaxBracket[];
      notes: string;
    }>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'policy:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(statutoryPolicies)
        .where(eq(statutoryPolicies.id, policyId))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy Chính sách pháp lý.');

      const [lockedUse] = await db
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(and(eq(payrollRuns.policyId, policyId), eq(payrollRuns.status, 'LOCKED')))
        .limit(1);
      if (lockedUse) {
        throw new BadRequestException(
          'Chính sách này đã được ghim bởi kỳ lương LOCKED bất biến (ADR-0004). Vui lòng tạo phiên bản chính sách mới theo ngày hiệu lực mới.',
        );
      }

      const nextZone1 = body.regionalMinWageZone1Vnd ?? existing.regionalMinWageZone1Vnd;
      const [updated] = await db
        .update(statutoryPolicies)
        .set({
          effectiveFrom: body.effectiveFrom ?? existing.effectiveFrom,
          baseSalaryCapVnd: body.baseSalaryCapVnd ?? existing.baseSalaryCapVnd,
          regionalMinWageVnd: nextZone1,
          regionalMinWageZone1Vnd: nextZone1,
          regionalMinWageZone2Vnd: body.regionalMinWageZone2Vnd ?? existing.regionalMinWageZone2Vnd,
          regionalMinWageZone3Vnd: body.regionalMinWageZone3Vnd ?? existing.regionalMinWageZone3Vnd,
          regionalMinWageZone4Vnd: body.regionalMinWageZone4Vnd ?? existing.regionalMinWageZone4Vnd,
          personalDeductionVnd: body.personalDeductionVnd ?? existing.personalDeductionVnd,
          dependentDeductionVnd: body.dependentDeductionVnd ?? existing.dependentDeductionVnd,
          employeeBhxhRate:
            typeof body.employeeBhxhRate === 'number'
              ? body.employeeBhxhRate.toFixed(4)
              : existing.employeeBhxhRate,
          employeeBhytRate:
            typeof body.employeeBhytRate === 'number'
              ? body.employeeBhytRate.toFixed(4)
              : existing.employeeBhytRate,
          employeeBhtnRate:
            typeof body.employeeBhtnRate === 'number'
              ? body.employeeBhtnRate.toFixed(4)
              : existing.employeeBhtnRate,
          employerBhxhRate:
            typeof body.employerBhxhRate === 'number'
              ? body.employerBhxhRate.toFixed(4)
              : existing.employerBhxhRate,
          employerBhytRate:
            typeof body.employerBhytRate === 'number'
              ? body.employerBhytRate.toFixed(4)
              : existing.employerBhytRate,
          employerBhtnRate:
            typeof body.employerBhtnRate === 'number'
              ? body.employerBhtnRate.toFixed(4)
              : existing.employerBhtnRate,
          employerKpcdRate:
            typeof body.employerKpcdRate === 'number'
              ? body.employerKpcdRate.toFixed(4)
              : existing.employerKpcdRate,
          taxBracketsJson: body.taxBrackets ?? existing.taxBracketsJson,
          notes: body.notes !== undefined ? body.notes.trim() || null : existing.notes,
        })
        .where(eq(statutoryPolicies.id, policyId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'statutory_policy:update',
        'statutory_policies',
        updated.id,
        { effectiveFrom: updated.effectiveFrom },
        headers,
      );
      return updated;
    });
  }

  async listPayrollAdjustments(
    actor: RequestContextActor,
    query?: { periodYear?: number; periodMonth?: number; legalEntityId?: string },
  ) {
    const auth = authorizeAction(actor, 'payroll:read', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rows, allEmps, allEntities] = await Promise.all([
        db.select().from(payrollAdjustments).orderBy(desc(payrollAdjustments.createdAt)),
        db.select().from(employees),
        db.select().from(legalEntities),
      ]);
      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const leMap = new Map(allEntities.map((le) => [le.id, le]));

      return rows
        .filter((a) => {
          if (actor.legalEntityId && a.legalEntityId !== actor.legalEntityId) return false;
          if (!actor.allowedLegalEntityIds.includes(a.legalEntityId)) return false;
          if (query?.legalEntityId && query.legalEntityId !== 'ALL' && a.legalEntityId !== query.legalEntityId) {
            return false;
          }
          if (query?.periodYear && a.periodYear !== query.periodYear) return false;
          if (query?.periodMonth && a.periodMonth !== query.periodMonth) return false;
          return true;
        })
        .map((a) => {
          const emp = empMap.get(a.employeeId);
          const le = leMap.get(a.legalEntityId);
          return {
            ...a,
            createdAt: a.createdAt.toISOString(),
            updatedAt: a.updatedAt.toISOString(),
            employeeCode: emp?.employeeCode ?? '',
            employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
            legalEntityCode: le?.code ?? '',
          };
        });
    });
  }

  async createPayrollAdjustment(
    actor: RequestContextActor,
    body: {
      legalEntityId: string;
      employeeId: string;
      periodYear: number;
      periodMonth: number;
      adjustmentType: 'BONUS' | 'COMMISSION' | 'RETRO_PAY' | 'ADVANCE_RECOVERY' | 'DEDUCTION';
      direction: 'ADDITION' | 'DEDUCTION';
      taxTreatment: 'TAXABLE' | 'NON_TAXABLE';
      amountVnd: number;
      reason: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'payroll:calculate', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed && actor.role !== 'TENANT_ADMIN') {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, body.employeeId))
        .limit(1);
      if (!emp || emp.legalEntityId !== body.legalEntityId) {
        throw new BadRequestException('Nhân sự không tồn tại hoặc không thuộc Pháp nhân đã chọn.');
      }

      const [lockedRun] = await db
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.legalEntityId, body.legalEntityId),
            eq(payrollRuns.periodYear, body.periodYear),
            eq(payrollRuns.periodMonth, body.periodMonth),
            eq(payrollRuns.status, 'LOCKED'),
          ),
        )
        .limit(1);
      if (lockedRun) {
        throw new BadRequestException(
          `Kỳ lương ${body.periodMonth}/${body.periodYear} đã LOCKED bất biến. Vui lòng tạo khoản điều chỉnh cho kỳ tiếp theo.`,
        );
      }

      const [created] = await db
        .insert(payrollAdjustments)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          employeeId: body.employeeId,
          periodYear: body.periodYear,
          periodMonth: body.periodMonth,
          adjustmentType: body.adjustmentType,
          direction: body.direction,
          taxTreatment: body.direction === 'DEDUCTION' ? 'NON_TAXABLE' : body.taxTreatment,
          amountVnd: body.amountVnd,
          reason: body.reason.trim(),
          status: 'PENDING',
          createdBy: actor.email,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll_adjustment:create',
        'payroll_adjustments',
        created.id,
        {
          employeeCode: emp.employeeCode,
          period: `${body.periodYear}-${String(body.periodMonth).padStart(2, '0')}`,
          adjustmentType: created.adjustmentType,
          direction: created.direction,
          amountVnd: created.amountVnd,
        },
        headers,
      );
      return created;
    });
  }

  async cancelPayrollAdjustment(
    actor: RequestContextActor,
    adjustmentId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(payrollAdjustments)
        .where(eq(payrollAdjustments.id, adjustmentId))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy khoản điều chỉnh lương.');

      const auth = authorizeAction(actor, 'payroll:calculate', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: existing.legalEntityId,
      });
      if (!auth.allowed && actor.role !== 'TENANT_ADMIN') {
        throw new ForbiddenException(auth.guidedError);
      }

      if (existing.appliedPayrollRunId) {
        const [run] = await db
          .select({ status: payrollRuns.status })
          .from(payrollRuns)
          .where(eq(payrollRuns.id, existing.appliedPayrollRunId))
          .limit(1);
        if (run?.status === 'LOCKED') {
          throw new BadRequestException('Khoản điều chỉnh đã được chốt trong kỳ lương LOCKED, không thể hủy.');
        }
      }

      const [cancelled] = await db
        .update(payrollAdjustments)
        .set({ status: 'CANCELLED', appliedPayrollRunId: null, updatedAt: new Date() })
        .where(eq(payrollAdjustments.id, adjustmentId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll_adjustment:cancel',
        'payroll_adjustments',
        adjustmentId,
        { amountVnd: existing.amountVnd, reason: existing.reason },
        headers,
      );
      return cancelled;
    });
  }

  /**
   * Recalculates a DRAFT or CALCULATED payroll run in place:
   * Releases previously applied adjustments back to PENDING, wipes draft payslips,
   * and recalculates using the latest attendance confirmations + adjustments + regional min wage.
   */
  async recalculateRun(
    actor: RequestContextActor,
    runId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    // Atomic single-transaction recalculate: locks run FOR UPDATE, resets adjustments, deletes old run,
    // and calculates new run inside the SAME DB transaction so any failure rolls back cleanly!
    return this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      await client.query(`SELECT id FROM payroll_runs WHERE id = $1 FOR UPDATE`, [runId]);
      const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).limit(1);
      if (!run) throw new BadRequestException('Không tìm thấy kỳ lương.');

      const auth = authorizeAction(actor, 'payroll:calculate', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: run.legalEntityId,
      });
      if (!auth.allowed && actor.role !== 'TENANT_ADMIN') {
        throw new ForbiddenException(auth.guidedError);
      }

      if (run.status !== 'DRAFT' && run.status !== 'CALCULATED') {
        throw new BadRequestException(
          `Chỉ có thể tính lại kỳ lương ở trạng thái DRAFT hoặc CALCULATED (hiện tại: ${run.status}).`,
        );
      }

      await db
        .update(payrollAdjustments)
        .set({ status: 'PENDING', appliedPayrollRunId: null, updatedAt: new Date() })
        .where(eq(payrollAdjustments.appliedPayrollRunId, run.id));
      await db.delete(payrollRuns).where(eq(payrollRuns.id, run.id));

      return this.calculateRun(
        actor,
        {
          legalEntityId: run.legalEntityId,
          periodYear: run.periodYear,
          periodMonth: run.periodMonth,
          standardWorkDays: run.standardWorkDays,
          calculationMode: run.calculationMode as PayrollCalculationMode,
          runType: run.runType as PayrollRunType,
        },
        headers,
        db,
      );
    });
  }
}
