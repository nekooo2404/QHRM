import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type { PayrollRunStatus, PayslipPasswordRule } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import {
  departments,
  emailDispatchLogs,
  employees,
  employmentContracts,
  legalEntities,
  payrollRuns,
  payslipPasswordPolicies,
  payslips,
  statutoryPolicies,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { authorizeAction } from '../../iam/domain/rbac-policy';
import { evaluateEntitlementCeiling } from '../../iam/domain/entitlement-guard';
import {
  DEFAULT_VN_2025_POLICY,
  calculateGrossToNetPayslip,
  transitionPayrollRunStatus,
  type StatutoryPolicyConfig,
  type TaxBracket,
} from '../domain/vn-payroll-calculator';
import {
  buildPayslipEmailBrief,
  generatePasswordProtectedPayslipPdf,
  resolvePayslipPdfPassword,
  type PayslipPasswordPolicy,
} from '../domain/payslip-pdf-security';

interface HttpBinaryResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

function mapPolicyRow(row: typeof statutoryPolicies.$inferSelect | undefined): StatutoryPolicyConfig {
  if (!row) return DEFAULT_VN_2025_POLICY;
  return {
    effectiveFrom: row.effectiveFrom,
    baseSalaryCapVnd: row.baseSalaryCapVnd,
    regionalMinWageVnd: row.regionalMinWageVnd,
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

@Controller('api/v1/payroll')
export class PayrollController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
  ) {}

  @Get('runs')
  async listRuns(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);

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
        db.select().from(payrollRuns).orderBy(desc(payrollRuns.createdAt)),
        db.select().from(legalEntities),
        db.select().from(statutoryPolicies).orderBy(desc(statutoryPolicies.effectiveFrom)).limit(1),
        db.select().from(payslipPasswordPolicies).limit(1),
        db
          .select()
          .from(emailDispatchLogs)
          .where(eq(emailDispatchLogs.emailType, 'PAYSLIP_PDF'))
          .orderBy(desc(emailDispatchLogs.sentAt)),
      ]);

      const leMap = new Map(allEntities.map((le) => [le.id, le]));
      const runs = allRuns
        .filter((r) => !actor.legalEntityId || r.legalEntityId === actor.legalEntityId)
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
          attachmentFileName: m.attachmentFileName ?? undefined,
          passwordHint: m.passwordHint ?? undefined,
          sentAt: m.sentAt.toISOString(),
        })),
      };
    });
  }

  @Post('password-policy')
  async updatePasswordPolicy(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: { rule: PayslipPasswordRule; customPrefix?: string; customHint?: string },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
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
      );

      return {
        rule: body.rule,
        customPrefix: body.customPrefix,
        customHint: body.customHint,
      };
    });
  }

  @Post('runs/:id/send-payslip-emails')
  async sendPayslipEmails(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') runId: string,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).limit(1);
      if (!run) {
        throw new BadRequestException('Không tìm thấy kỳ lương.');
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
      let sentCount = 0;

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
          legalEntityName: le?.name ?? 'QHrm',
          periodMonth: run.periodMonth,
          periodYear: run.periodYear,
          policy,
        });

        await db.insert(emailDispatchLogs).values({
          enterpriseId: actor.enterpriseId,
          employeeId: emp.id,
          emailType: 'PAYSLIP_PDF',
          recipientEmail: email.to,
          subject: email.subject,
          bodyText: email.bodyText,
          attachmentFileName: email.attachmentFileName,
          passwordHint: email.passwordHint,
          sentAt: now,
        });
        sentCount += 1;
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'payroll:send_payslip_emails',
        'payroll_runs',
        run.id,
        { sentCount, passwordRule: policy.rule },
      );

      return { sentCount, passwordRule: policy.rule, dispatchedAt: now.toISOString() };
    });
  }

  @Get('payslips/:id/pdf')
  async downloadProtectedPayslipPdf(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') payslipId: string,
    @Res() res: HttpBinaryResponse,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    const data = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [slip] = await db.select().from(payslips).where(eq(payslips.id, payslipId)).limit(1);
      if (!slip) return null;

      if (actor.role === 'EMPLOYEE' && slip.employeeId !== actor.employeeId) {
        throw new ForbiddenException({
          code: 'FORBIDDEN_SCOPE',
          message: 'Nhân viên chỉ được tải phiếu lương của chính mình.',
          action: 'payslip:download_pdf',
          routeTo: 'COMPANY_OWNER',
        });
      }

      const [[emp], [run], [le], pwdRows] = await Promise.all([
        db.select().from(employees).where(eq(employees.id, slip.employeeId)).limit(1),
        db.select().from(payrollRuns).where(eq(payrollRuns.id, slip.payrollRunId)).limit(1),
        db.select().from(legalEntities).where(eq(legalEntities.id, slip.legalEntityId)).limit(1),
        db.select().from(payslipPasswordPolicies).limit(1),
      ]);

      await this.actorResolver.recordAudit(db, actor, 'payslip:download_pdf', 'payslips', slip.id);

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
      legalEntityName: data.le?.name ?? 'QHrm',
      periodLabel: `${String(data.run.periodMonth).padStart(2, '0')}/${data.run.periodYear}`,
      workedDays: Number(data.slip.workedDays),
      grossIncomeVnd: data.slip.grossIncomeVnd,
      employeeInsuranceVnd:
        data.slip.employeeBhxhVnd + data.slip.employeeBhytVnd + data.slip.employeeBhtnVnd,
      pitVnd: data.slip.pitVnd,
      netPayVnd: data.slip.netPayVnd,
      userPassword: password,
    });

    const fileName = `PhieuLuong_${data.emp.employeeCode}_${data.run.periodYear}-${String(data.run.periodMonth).padStart(2, '0')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(pdfBuffer);
  }

  @Get('runs/:id/payslips')
  async listRunPayslips(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') runId: string,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).limit(1);
      if (!run) {
        throw new BadRequestException('Không tìm thấy kỳ lương.');
      }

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

  @Get('my-payslips')
  async listMyPayslips(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);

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
          periodYear: run?.periodYear ?? 2026,
          periodMonth: run?.periodMonth ?? 12,
          runStatus: run?.status ?? 'CALCULATED',
          legalEntityName: le?.name ?? '',
        };
      });
    });
  }

  @Post('runs/calculate')
  async calculateRun(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body()
    body: {
      legalEntityId: string;
      periodYear: number;
      periodMonth: number;
      standardWorkDays?: number;
    },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    const auth = authorizeAction(actor, 'payroll:calculate', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed && actor.role !== 'TENANT_ADMIN') {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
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
          ),
        )
        .limit(1);

      if (existingRun) {
        throw new BadRequestException(
          `Kỳ lương ${body.periodMonth}/${body.periodYear} cho Pháp nhân này đã tồn tại (trạng thái: ${existingRun.status}).`,
        );
      }

      const [policyRow] = await db
        .select()
        .from(statutoryPolicies)
        .orderBy(desc(statutoryPolicies.effectiveFrom))
        .limit(1);
      if (!policyRow) {
        throw new BadRequestException('Enterprise chưa cấu hình Statutory Policy.');
      }

      const policy = mapPolicyRow(policyRow);
      const standardWorkDays = body.standardWorkDays ?? 22;

      const [entityEmployees, allContracts] = await Promise.all([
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
      ]);

      const [run] = await db
        .insert(payrollRuns)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          periodYear: body.periodYear,
          periodMonth: body.periodMonth,
          standardWorkDays,
          policyId: policyRow.id,
          policyEffectiveFrom: policyRow.effectiveFrom,
          status: 'CALCULATED',
          totalGrossVnd: 0,
          totalNetVnd: 0,
          totalEmployerCostVnd: 0,
          previousNetVnd: 0,
        })
        .returning();

      let totalGross = 0;
      let totalNet = 0;
      let totalEmployer = 0;

      for (const emp of entityEmployees) {
        const contract = allContracts.find((c) => c.employeeId === emp.id);
        if (!contract) continue;

        const calc = calculateGrossToNetPayslip(
          {
            baseSalaryVnd: contract.baseSalaryVnd,
            insuranceSalaryVnd: contract.insuranceSalaryVnd,
            taxableAllowanceVnd: contract.taxableAllowanceVnd,
            nonTaxableAllowanceVnd: contract.nonTaxableAllowanceVnd,
            standardWorkDays,
            workedDays: standardWorkDays,
            paidLeaveDays: 0,
            otWeekdayHours: 0,
            otWeekendHours: 0,
            otHolidayHours: 0,
            otNightHours: 0,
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
          workedDays: String(standardWorkDays),
          paidLeaveDays: '0.00',
          baseSalaryVnd: contract.baseSalaryVnd,
          proratedSalaryVnd: calc.proratedSalaryVnd,
          overtimePayVnd: calc.overtimePayVnd,
          taxableAllowanceVnd: contract.taxableAllowanceVnd,
          nonTaxableAllowanceVnd: contract.nonTaxableAllowanceVnd,
          grossIncomeVnd: calc.grossIncomeVnd,
          employeeBhxhVnd: calc.employeeBhxhVnd,
          employeeBhytVnd: calc.employeeBhytVnd,
          employeeBhtnVnd: calc.employeeBhtnVnd,
          employerInsuranceVnd: calc.employerInsuranceVnd,
          taxableIncomeVnd: calc.taxableIncomeVnd,
          pitVnd: calc.pitVnd,
          netPayVnd: calc.netPayVnd,
          snapshotJson: { policyEffectiveFrom: policyRow.effectiveFrom, calc },
        });
      }

      const [updatedRun] = await db
        .update(payrollRuns)
        .set({
          totalGrossVnd: totalGross,
          totalNetVnd: totalNet,
          totalEmployerCostVnd: totalEmployer,
          previousNetVnd: Math.round(totalNet * 0.98),
        })
        .where(eq(payrollRuns.id, run.id))
        .returning();

      await this.actorResolver.recordAudit(db, actor, 'payroll:calculate_run', 'payroll_runs', run.id, {
        legalEntityId: body.legalEntityId,
        period: `${body.periodYear}-${body.periodMonth}`,
        totalNetVnd: totalNet,
      });

      return updatedRun;
    });
  }

  @Post('runs/:id/transition')
  async transitionRun(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() body: { targetStatus: PayrollRunStatus },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, id)).limit(1);
      if (!run) {
        throw new BadRequestException('Không tìm thấy kỳ lương.');
      }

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
      const auth = authorizeAction(actor, permMap[body.targetStatus], {
        enterpriseId: actor.enterpriseId,
        legalEntityId: run.legalEntityId,
      });
      if (!auth.allowed) {
        throw new ForbiddenException(auth.guidedError);
      }

      const decision = transitionPayrollRunStatus(run.status as PayrollRunStatus, body.targetStatus);
      if (!decision.allowed) {
        throw new BadRequestException(decision.reason);
      }

      const [updated] = await db
        .update(payrollRuns)
        .set({
          status: decision.nextStatus,
          lockedAt: decision.nextStatus === 'LOCKED' ? new Date() : run.lockedAt,
        })
        .where(eq(payrollRuns.id, run.id))
        .returning();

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
}
