import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, asc, desc, eq } from 'drizzle-orm';
import type {
  KpiCycleType,
  KpiGradeMultipliers,
  ProbationCriterionScore,
  ProbationRecommendation,
  RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import {
  departments,
  documentTemplates,
  employees,
  employmentContracts,
  esignEnvelopes,
  kpiCycles,
  kpiEvaluationItems,
  kpiEvaluations,
  legalEntities,
  lifecycleChecklists,
  lifecycleChecklistTasks,
  payrollAdjustments,
  payrollRuns,
  probationReviews,
} from '../../../infrastructure/db/schema';
import { NotificationHubService } from '../../../infrastructure/notifications/notification-hub.service';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { getRoleScope } from '../../iam/domain/rbac-policy';
import { getVnTodayIso } from '../../../shared/vn-date';
import {
  DEFAULT_KPI_GRADE_MULTIPLIERS,
  DEFAULT_KPI_TEMPLATE_ITEMS,
  assertKpiWeightsSumTo100,
  calculateRecommendedKpiBonus,
  computeWeightedKpiScore,
} from '../domain/performance-scoring';
import {
  DEFAULT_PROBATION_CRITERIA,
  computeOfficialContractDates,
  computeProbationScorePct,
  evaluateVietnamProbationCompliance,
} from '../domain/probation-review-policy';
import {
  getDefaultChecklistTasks,
  getDefaultVietnameseDocumentTemplates,
  renderDocumentTemplate,
} from '../domain/contract-template-engine';

@Injectable()
export class Wave3PerformanceUseCases {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(NotificationHubService) private readonly notificationHub: NotificationHubService,
  ) {}

  private isHrOrExecutive(actor: RequestContextActor): boolean {
    return (
      actor.role === 'TENANT_ADMIN' ||
      actor.role === 'PLATFORM_ADMIN' ||
      actor.role === 'ENTITY_HR_ADMIN' ||
      actor.role === 'PAYROLL_ADMIN' ||
      Boolean(actor.isCompanyOwner)
    );
  }

  private assertCanManagePerformance(actor: RequestContextActor, action: string) {
    if (!this.isHrOrExecutive(actor) && actor.role !== 'LINE_MANAGER') {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Chỉ Quản lý, HR Admin hoặc Chủ doanh nghiệp mới có quyền đánh giá & duyệt KPI / thử việc.',
        action,
        routeTo: 'COMPANY_OWNER',
      });
    }
  }

  private assertCanManageTargetEmployee(
    actor: RequestContextActor,
    target: { employeeId: string; legalEntityId: string; departmentId: string | null },
    action: string,
  ) {
    this.assertCanManagePerformance(actor, action);
    if (actor.employeeId && actor.employeeId === target.employeeId && !actor.isCompanyOwner) {
      throw new ForbiddenException('Không thể tự chấm điểm, chốt thưởng hoặc phê duyệt thử việc cho chính mình.');
    }
    if (
      actor.role === 'TENANT_ADMIN' ||
      actor.role === 'PLATFORM_ADMIN' ||
      actor.isCompanyOwner
    ) {
      return;
    }
    if (actor.role === 'ENTITY_HR_ADMIN' || actor.role === 'PAYROLL_ADMIN') {
      if (!actor.allowedLegalEntityIds.includes(target.legalEntityId)) {
        throw new ForbiddenException('Bạn không có quyền đánh giá/duyệt nhân sự thuộc Pháp nhân khác.');
      }
      return;
    }
    if (actor.role === 'LINE_MANAGER') {
      const allowedDepts =
        actor.allowedDepartmentIds && actor.allowedDepartmentIds.length > 0
          ? actor.allowedDepartmentIds
          : actor.departmentId
            ? [actor.departmentId]
            : [];
      if (
        !actor.allowedLegalEntityIds.includes(target.legalEntityId) ||
        !target.departmentId ||
        !allowedDepts.includes(target.departmentId)
      ) {
        throw new ForbiddenException('Quản lý trực tiếp chỉ được đánh giá nhân sự trong phòng ban trực thuộc mình.');
      }
    }
  }

  private assertCanSyncPayroll(
    actor: RequestContextActor,
    action: string,
    targetLegalEntityId?: string | null,
  ) {
    if (!this.isHrOrExecutive(actor)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Chỉ HR Admin, Kế toán lương hoặc Chủ doanh nghiệp mới có quyền đẩy thưởng KPI sang bảng lương.',
        action,
        routeTo: 'COMPANY_OWNER',
      });
    }
    if (
      targetLegalEntityId &&
      !actor.isCompanyOwner &&
      actor.role !== 'TENANT_ADMIN' &&
      actor.role !== 'PLATFORM_ADMIN' &&
      !actor.allowedLegalEntityIds.includes(targetLegalEntityId)
    ) {
      throw new ForbiddenException('Bạn không có quyền đẩy thưởng sang bảng lương của Pháp nhân khác.');
    }
  }

  async getOverview(actor: RequestContextActor, cycleId?: string, legalEntityId?: string) {
    const scope = getRoleScope(actor.role);
    const todayIso = getVnTodayIso();

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [cycleRows, allEvalRows, allItemRows, empRows, deptRows, entityRows, contractRows, probRows] =
        await Promise.all([
          db.select().from(kpiCycles).orderBy(desc(kpiCycles.createdAt)),
          db.select().from(kpiEvaluations).orderBy(desc(kpiEvaluations.updatedAt)),
          db.select().from(kpiEvaluationItems).orderBy(asc(kpiEvaluationItems.sortOrder)),
          db.select().from(employees),
          db.select().from(departments),
          db.select().from(legalEntities),
          db.select().from(employmentContracts).orderBy(desc(employmentContracts.startDate)),
          db.select().from(probationReviews).orderBy(desc(probationReviews.createdAt)),
        ]);

      const empById = new Map(empRows.map((e) => [e.id, e]));
      const deptById = new Map(deptRows.map((d) => [d.id, d]));
      const entityById = new Map(entityRows.map((l) => [l.id, l]));

      // Latest contract per employee
      const latestContractByEmp = new Map<string, typeof contractRows[number]>();
      for (const c of contractRows) {
        if (!latestContractByEmp.has(c.employeeId)) {
          latestContractByEmp.set(c.employeeId, c);
        }
      }

      const itemsByEval = new Map<string, typeof allItemRows>();
      for (const it of allItemRows) {
        const list = itemsByEval.get(it.evaluationId) ?? [];
        list.push(it);
        itemsByEval.set(it.evaluationId, list);
      }

      // Visibility filter by RBAC scope
      const canSeeEmployee = (empId: string, leId: string): boolean => {
        if (legalEntityId && legalEntityId !== 'ALL' && leId !== legalEntityId) {
          return false;
        }
        if (actor.role === 'TENANT_ADMIN' || actor.role === 'PLATFORM_ADMIN' || actor.isCompanyOwner) {
          return true;
        }
        if (actor.employeeId && empId === actor.employeeId) return true;
        if (actor.role === 'ENTITY_HR_ADMIN' || actor.role === 'PAYROLL_ADMIN') {
          return actor.allowedLegalEntityIds.includes(leId);
        }
        if (actor.role === 'LINE_MANAGER') {
          const emp = empById.get(empId);
          const allowedDepts =
            actor.allowedDepartmentIds && actor.allowedDepartmentIds.length > 0
              ? actor.allowedDepartmentIds
              : actor.departmentId
                ? [actor.departmentId]
                : [];
          return Boolean(
            emp &&
              actor.allowedLegalEntityIds.includes(leId) &&
              emp.departmentId &&
              allowedDepts.includes(emp.departmentId),
          );
        }
        if (scope === 'LEGAL_ENTITY' && actor.allowedLegalEntityIds.includes(leId)) return true;
        return false;
      };
      const canViewCompensation = this.isHrOrExecutive(actor);

      const visibleEvals = allEvalRows.filter((ev) => canSeeEmployee(ev.employeeId, ev.legalEntityId));

      const cycles = cycleRows.map((c) => {
        const evs = visibleEvals.filter((e) => e.cycleId === c.id);
        return {
          id: c.id,
          legalEntityId: c.legalEntityId,
          legalEntityName: c.legalEntityId ? entityById.get(c.legalEntityId)?.name ?? 'Pháp nhân' : 'Toàn doanh nghiệp',
          code: c.code,
          name: c.name,
          cycleType: c.cycleType,
          startDate: c.startDate,
          endDate: c.endDate,
          payoutPeriodYear: c.payoutPeriodYear,
          payoutPeriodMonth: c.payoutPeriodMonth,
          status: c.status,
          defaultBonusBasePct: Number(c.defaultBonusBasePct),
          gradeMultipliers: c.gradeMultipliersJson ?? DEFAULT_KPI_GRADE_MULTIPLIERS,
          totalEvaluations: evs.length,
          finalizedCount: evs.filter((e) => e.status === 'FINALIZED').length,
          syncedToPayrollCount: evs.filter((e) => Boolean(e.payrollAdjustmentId)).length,
          totalApprovedBonusVnd: evs.reduce((sum, e) => sum + Number(e.approvedBonusVnd ?? 0), 0),
        };
      });

      const activeCycleId = cycleId && cycles.some((c) => c.id === cycleId) ? cycleId : cycles[0]?.id ?? null;

      const evaluations = visibleEvals
        .filter((ev) => (!activeCycleId ? true : ev.cycleId === activeCycleId))
        .map((ev) => {
          const emp = empById.get(ev.employeeId);
          const contract = latestContractByEmp.get(ev.employeeId);
          const cycle = cycleRows.find((c) => c.id === ev.cycleId);
          return {
            id: ev.id,
            cycleId: ev.cycleId,
            cycleName: cycle?.name ?? '',
            cycleCode: cycle?.code ?? '',
            payoutPeriodYear: cycle?.payoutPeriodYear ?? new Date().getUTCFullYear(),
            payoutPeriodMonth: cycle?.payoutPeriodMonth ?? new Date().getUTCMonth() + 1,
            employeeId: ev.employeeId,
            employeeCode: emp?.employeeCode ?? 'N/A',
            employeeName: emp ? `${emp.lastName} ${emp.firstName}`.trim() : 'Nhân viên',
            employeeEmail: emp?.email ?? '',
            jobTitle: emp?.jobTitle ?? '',
            departmentName: emp?.departmentId ? deptById.get(emp.departmentId)?.name ?? '' : '',
            legalEntityName: entityById.get(ev.legalEntityId)?.name ?? '',
            baseSalaryVnd:
              canViewCompensation || ev.employeeId === actor.employeeId
                ? Number(contract?.baseSalaryVnd ?? 0)
                : 0,
            status: ev.status,
            selfScore: ev.selfScore !== null ? Number(ev.selfScore) : null,
            managerScore: ev.managerScore !== null ? Number(ev.managerScore) : null,
            finalScore: ev.finalScore !== null ? Number(ev.finalScore) : null,
            grade: ev.grade,
            bonusMultiplier: ev.bonusMultiplier !== null ? Number(ev.bonusMultiplier) : null,
            recommendedBonusVnd: Number(ev.recommendedBonusVnd ?? 0),
            approvedBonusVnd: Number(ev.approvedBonusVnd ?? 0),
            selfComment: ev.selfComment ?? '',
            managerComment: ev.managerComment ?? '',
            payrollAdjustmentId: ev.payrollAdjustmentId,
            syncedToPayrollAt: ev.syncedToPayrollAt?.toISOString() ?? null,
            isMine: Boolean(actor.employeeId && ev.employeeId === actor.employeeId),
            items: (itemsByEval.get(ev.id) ?? []).map((it) => ({
              id: it.id,
              title: it.title,
              metricUnit: it.metricUnit,
              targetValue: it.targetValue,
              actualValue: it.actualValue ?? '',
              weightPct: it.weightPct,
              selfScore: it.selfScore !== null ? Number(it.selfScore) : null,
              managerScore: it.managerScore !== null ? Number(it.managerScore) : null,
              evidenceNote: it.evidenceNote ?? '',
            })),
          };
        });

      const visibleProbationReviews = probRows
        .filter((pr) => canSeeEmployee(pr.employeeId, pr.legalEntityId))
        .map((pr) => {
          const emp = empById.get(pr.employeeId);
          const contract = latestContractByEmp.get(pr.employeeId);
          const compliance = evaluateVietnamProbationCompliance({
            startDateIso: pr.probationStartDate,
            endDateIso: pr.probationEndDate,
            referenceDateIso: todayIso,
          });
          return {
            id: pr.id,
            employeeId: pr.employeeId,
            employeeCode: emp?.employeeCode ?? 'N/A',
            employeeName: emp ? `${emp.lastName} ${emp.firstName}`.trim() : 'Nhân viên',
            employeeEmail: emp?.email ?? '',
            jobTitle: emp?.jobTitle ?? '',
            departmentName: emp?.departmentId ? deptById.get(emp.departmentId)?.name ?? '' : '',
            legalEntityName: entityById.get(pr.legalEntityId)?.name ?? '',
            currentBaseSalaryVnd:
              canViewCompensation || pr.employeeId === actor.employeeId
                ? Number(contract?.baseSalaryVnd ?? 0)
                : 0,
            currentInsuranceSalaryVnd:
              canViewCompensation || pr.employeeId === actor.employeeId
                ? Number(contract?.insuranceSalaryVnd ?? 0)
                : 0,
            probationStartDate: pr.probationStartDate,
            probationEndDate: pr.probationEndDate,
            status: pr.status,
            criteriaScores: pr.criteriaScoresJson ?? DEFAULT_PROBATION_CRITERIA,
            overallScorePct: pr.overallScorePct !== null ? Number(pr.overallScorePct) : null,
            selfReflection: pr.selfReflection ?? '',
            managerFeedback: pr.managerFeedback ?? '',
            recommendation: pr.recommendation,
            proposedContractType: pr.proposedContractType,
            proposedBaseSalaryVnd: pr.proposedBaseSalaryVnd ? Number(pr.proposedBaseSalaryVnd) : null,
            proposedInsuranceSalaryVnd: pr.proposedInsuranceSalaryVnd
              ? Number(pr.proposedInsuranceSalaryVnd)
              : null,
            renewedContractId: pr.renewedContractId,
            issuedEsignEnvelopeId: pr.issuedEsignEnvelopeId,
            spawnedChecklistId: pr.spawnedChecklistId,
            decidedBy: pr.decidedBy,
            decidedAt: pr.decidedAt?.toISOString() ?? null,
            isMine: Boolean(actor.employeeId && pr.employeeId === actor.employeeId),
            compliance,
          };
        });

      const reviewedEmpIds = new Set(probRows.map((p) => p.employeeId));
      const probationCandidates = empRows
        .filter((e) => {
          if (e.status !== 'ACTIVE' || reviewedEmpIds.has(e.id)) return false;
          if (!canSeeEmployee(e.id, e.legalEntityId)) return false;
          const latest = latestContractByEmp.get(e.id);
          return latest?.contractType === 'PROBATION' && latest.status === 'ACTIVE';
        })
        .map((e) => {
          const latest = latestContractByEmp.get(e.id)!;
          const defaultEnd =
            latest.endDate ??
            new Date(new Date(`${latest.startDate}T00:00:00Z`).getTime() + 59 * 86_400_000)
              .toISOString()
              .slice(0, 10);
          return {
            employeeId: e.id,
            employeeCode: e.employeeCode,
            employeeName: `${e.lastName} ${e.firstName}`.trim(),
            jobTitle: e.jobTitle,
            departmentName: e.departmentId ? deptById.get(e.departmentId)?.name ?? '' : '',
            probationStartDate: latest.startDate,
            probationEndDate: defaultEnd,
            baseSalaryVnd: Number(latest.baseSalaryVnd),
            compliance: evaluateVietnamProbationCompliance({
              startDateIso: latest.startDate,
              endDateIso: defaultEnd,
              referenceDateIso: todayIso,
            }),
          };
        });

      const myPendingKpiCount = evaluations.filter((e) => e.isMine && e.status === 'PENDING_SELF').length;
      const myPendingProbationCount = visibleProbationReviews.filter(
        (p) => p.isMine && p.status === 'PENDING_SELF',
      ).length;

      return {
        activeCycleId,
        canManagePerformance: this.isHrOrExecutive(actor) || actor.role === 'LINE_MANAGER',
        canSyncPayroll: this.isHrOrExecutive(actor),
        cycles,
        evaluations,
        probationReviews: visibleProbationReviews,
        probationCandidates,
        myPendingCount: myPendingKpiCount + myPendingProbationCount,
      };
    });
  }

  async createKpiCycle(
    actor: RequestContextActor,
    body: {
      legalEntityId?: string | null;
      code: string;
      name: string;
      cycleType: KpiCycleType;
      startDate: string;
      endDate: string;
      payoutPeriodYear: number;
      payoutPeriodMonth: number;
      defaultBonusBasePct: number;
      gradeMultipliers?: KpiGradeMultipliers;
      autoEnrollActiveEmployees: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePerformance(actor, 'kpi_cycle:create');

    const created = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [cycle] = await db
        .insert(kpiCycles)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId ?? null,
          code: body.code.toUpperCase(),
          name: body.name,
          cycleType: body.cycleType,
          startDate: body.startDate,
          endDate: body.endDate,
          payoutPeriodYear: body.payoutPeriodYear,
          payoutPeriodMonth: body.payoutPeriodMonth,
          status: 'OPEN',
          defaultBonusBasePct: String(body.defaultBonusBasePct),
          gradeMultipliersJson: body.gradeMultipliers ?? DEFAULT_KPI_GRADE_MULTIPLIERS,
          createdBy: actor.email,
        })
        .returning();

      const enrolledRecipients: Array<{ employeeId: string; email: string }> = [];

      if (body.autoEnrollActiveEmployees) {
        const activeEmps = await db
          .select()
          .from(employees)
          .where(eq(employees.status, 'ACTIVE'));

        const scopedEmps = body.legalEntityId
          ? activeEmps.filter((e) => e.legalEntityId === body.legalEntityId)
          : activeEmps;

        for (const emp of scopedEmps) {
          const [ev] = await db
            .insert(kpiEvaluations)
            .values({
              enterpriseId: actor.enterpriseId,
              legalEntityId: emp.legalEntityId,
              cycleId: cycle.id,
              employeeId: emp.id,
              status: 'PENDING_SELF',
            })
            .returning();

          await db.insert(kpiEvaluationItems).values(
            DEFAULT_KPI_TEMPLATE_ITEMS.map((item, idx) => ({
              enterpriseId: actor.enterpriseId,
              evaluationId: ev.id,
              title: item.title,
              metricUnit: item.metricUnit,
              targetValue: item.targetValue,
              weightPct: item.weightPct,
              sortOrder: idx,
            })),
          );

          enrolledRecipients.push({ employeeId: emp.id, email: emp.email });
        }
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'kpi_cycle:create',
        'kpi_cycles',
        cycle.id,
        { code: cycle.code, enrolledCount: enrolledRecipients.length },
        headers,
      );

      return { cycle, enrolledRecipients };
    });

    if (created.enrolledRecipients.length > 0) {
      await this.notificationHub.notifyMany(actor.enterpriseId, created.enrolledRecipients, {
        category: 'SYSTEM',
        title: `Mở kỳ đánh giá KPI: ${created.cycle.name}`,
        body: `Kỳ đánh giá "${created.cycle.name}" đã mở. Vui lòng vào Không gian của tôi (ESS) để thực hiện tự đánh giá KPI.`,
        actionUrl: '/ess',
        resourceType: 'kpi_cycles',
        resourceId: created.cycle.id,
        sendEmail: false,
      });
    }

    return {
      ...created.cycle,
      enrolledCount: created.enrolledRecipients.length,
    };
  }

  async createEvaluation(
    actor: RequestContextActor,
    body: {
      cycleId: string;
      employeeId: string;
      items?: Array<{
        title: string;
        metricUnit: string;
        targetValue: string;
        actualValue?: string;
        weightPct: number;
      }>;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePerformance(actor, 'kpi_evaluation:create');

    const goalItems: Array<{
      title: string;
      metricUnit: string;
      targetValue: string;
      actualValue?: string;
      weightPct: number;
    }> =
      body.items && body.items.length > 0
        ? body.items
        : DEFAULT_KPI_TEMPLATE_ITEMS.map((d) => ({ ...d, actualValue: undefined }));

    try {
      assertKpiWeightsSumTo100(goalItems);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : 'Tỷ trọng KPI không hợp lệ.');
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [[cycle], [emp]] = await Promise.all([
        db.select().from(kpiCycles).where(eq(kpiCycles.id, body.cycleId)).limit(1),
        db.select().from(employees).where(eq(employees.id, body.employeeId)).limit(1),
      ]);
      if (!cycle) throw new BadRequestException('Không tìm thấy kỳ đánh giá KPI.');
      if (!emp) throw new BadRequestException('Không tìm thấy nhân viên.');

      const [existing] = await db
        .select()
        .from(kpiEvaluations)
        .where(and(eq(kpiEvaluations.cycleId, cycle.id), eq(kpiEvaluations.employeeId, emp.id)))
        .limit(1);
      if (existing) {
        throw new BadRequestException('Nhân viên này đã có phiếu đánh giá trong kỳ KPI này.');
      }

      const [ev] = await db
        .insert(kpiEvaluations)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          cycleId: cycle.id,
          employeeId: emp.id,
          status: 'PENDING_SELF',
        })
        .returning();

      await db.insert(kpiEvaluationItems).values(
        goalItems.map((it, idx) => ({
          enterpriseId: actor.enterpriseId,
          evaluationId: ev.id,
          title: it.title,
          metricUnit: it.metricUnit || '%',
          targetValue: it.targetValue,
          actualValue: it.actualValue ?? null,
          weightPct: it.weightPct,
          sortOrder: idx,
        })),
      );

      await this.actorResolver.recordAudit(
        db,
        actor,
        'kpi_evaluation:create',
        'kpi_evaluations',
        ev.id,
        { cycleId: cycle.id, employeeCode: emp.employeeCode },
        headers,
      );

      return ev;
    });
  }

  async submitSelfReview(
    actor: RequestContextActor,
    evaluationId: string,
    body: {
      items: Array<{
        id: string;
        actualValue?: string;
        selfScore: number;
        evidenceNote?: string;
      }>;
      selfComment?: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [ev] = await db
        .select()
        .from(kpiEvaluations)
        .where(eq(kpiEvaluations.id, evaluationId))
        .limit(1);
      if (!ev) throw new BadRequestException('Không tìm thấy phiếu đánh giá KPI.');

      const isSelf = actor.employeeId && ev.employeeId === actor.employeeId;
      if (!isSelf && !this.isHrOrExecutive(actor)) {
        throw new ForbiddenException('Bạn chỉ có thể tự đánh giá phiếu KPI của chính mình.');
      }
      if (ev.status === 'FINALIZED') {
        throw new BadRequestException('Phiếu KPI đã chốt, không thể chỉnh sửa tự đánh giá.');
      }

      const existingItems = await db
        .select()
        .from(kpiEvaluationItems)
        .where(eq(kpiEvaluationItems.evaluationId, ev.id));

      const inputById = new Map(body.items.map((i) => [i.id, i]));
      const updatedForScore: Array<{ weightPct: number; selfScore: number }> = [];

      for (const item of existingItems) {
        const patch = inputById.get(item.id);
        const scoreVal = patch ? patch.selfScore : Number(item.selfScore ?? 0);
        updatedForScore.push({ weightPct: item.weightPct, selfScore: scoreVal });
        if (patch) {
          await db
            .update(kpiEvaluationItems)
            .set({
              selfScore: String(patch.selfScore),
              actualValue: patch.actualValue ?? item.actualValue,
              evidenceNote: patch.evidenceNote ?? item.evidenceNote,
            })
            .where(eq(kpiEvaluationItems.id, item.id));
        }
      }

      const selfScore = computeWeightedKpiScore(updatedForScore, 'selfScore');

      const [updated] = await db
        .update(kpiEvaluations)
        .set({
          selfScore: String(selfScore),
          selfComment: body.selfComment ?? ev.selfComment,
          status: ev.status === 'PENDING_SELF' ? 'PENDING_MANAGER' : ev.status,
          updatedAt: new Date(),
        })
        .where(eq(kpiEvaluations.id, ev.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'kpi_evaluation:self_review',
        'kpi_evaluations',
        ev.id,
        { selfScore },
        headers,
      );

      return updated;
    });
  }

  async submitManagerReview(
    actor: RequestContextActor,
    evaluationId: string,
    body: {
      items: Array<{
        id: string;
        actualValue?: string;
        managerScore: number;
        evidenceNote?: string;
      }>;
      managerComment?: string;
      approvedBonusVnd?: number;
      finalizeNow: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePerformance(actor, 'kpi_evaluation:manager_review');

    const result = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      await client.query(`SELECT id FROM kpi_evaluations WHERE id = $1 FOR UPDATE`, [evaluationId]);
      const [ev] = await db
        .select()
        .from(kpiEvaluations)
        .where(eq(kpiEvaluations.id, evaluationId))
        .limit(1);
      if (!ev) throw new BadRequestException('Không tìm thấy phiếu đánh giá KPI.');
      if (ev.payrollAdjustmentId) {
        throw new BadRequestException('Thưởng KPI đã được đẩy sang bảng lương, không thể sửa điểm.');
      }

      const [[cycle], [emp], [latestContract], existingItems] = await Promise.all([
        db.select().from(kpiCycles).where(eq(kpiCycles.id, ev.cycleId)).limit(1),
        db.select().from(employees).where(eq(employees.id, ev.employeeId)).limit(1),
        db
          .select()
          .from(employmentContracts)
          .where(eq(employmentContracts.employeeId, ev.employeeId))
          .orderBy(desc(employmentContracts.startDate))
          .limit(1),
        db
          .select()
          .from(kpiEvaluationItems)
          .where(eq(kpiEvaluationItems.evaluationId, ev.id)),
      ]);
      if (!cycle || !emp) throw new BadRequestException('Thiếu dữ liệu kỳ đánh giá hoặc nhân viên.');

      this.assertCanManageTargetEmployee(
        actor,
        { employeeId: emp.id, legalEntityId: emp.legalEntityId, departmentId: emp.departmentId },
        'kpi_evaluation:manager_review',
      );
      if (body.approvedBonusVnd !== undefined && !this.isHrOrExecutive(actor)) {
        throw new ForbiddenException('Chỉ HR Admin, Kế toán lương hoặc Chủ doanh nghiệp mới được điều chỉnh số tiền thưởng KPI.');
      }

      const inputById = new Map(body.items.map((i) => [i.id, i]));
      const scoredItems: Array<{ weightPct: number; managerScore: number }> = [];

      for (const item of existingItems) {
        const patch = inputById.get(item.id);
        const scoreVal = patch ? patch.managerScore : Number(item.managerScore ?? item.selfScore ?? 0);
        scoredItems.push({ weightPct: item.weightPct, managerScore: scoreVal });
        if (patch) {
          await db
            .update(kpiEvaluationItems)
            .set({
              managerScore: String(patch.managerScore),
              actualValue: patch.actualValue ?? item.actualValue,
              evidenceNote: patch.evidenceNote ?? item.evidenceNote,
            })
            .where(eq(kpiEvaluationItems.id, item.id));
        }
      }

      const managerScore = computeWeightedKpiScore(scoredItems, 'managerScore');
      const bonusCalc = calculateRecommendedKpiBonus({
        baseSalaryVnd: Number(latestContract?.baseSalaryVnd ?? 0),
        defaultBonusBasePct: Number(cycle.defaultBonusBasePct ?? 15),
        finalScore: managerScore,
        gradeMultipliers: cycle.gradeMultipliersJson,
      });

      const approvedBonusVnd =
        body.approvedBonusVnd !== undefined ? body.approvedBonusVnd : bonusCalc.recommendedBonusVnd;

      const [updated] = await db
        .update(kpiEvaluations)
        .set({
          reviewerEmployeeId: actor.employeeId ?? null,
          managerScore: String(managerScore),
          finalScore: String(managerScore),
          grade: bonusCalc.grade,
          bonusMultiplier: String(bonusCalc.multiplier),
          recommendedBonusVnd: bonusCalc.recommendedBonusVnd,
          approvedBonusVnd,
          managerComment: body.managerComment ?? ev.managerComment,
          status: body.finalizeNow ? 'FINALIZED' : 'CALIBRATED',
          updatedAt: new Date(),
        })
        .where(eq(kpiEvaluations.id, ev.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'kpi_evaluation:manager_review',
        'kpi_evaluations',
        ev.id,
        {
          employeeCode: emp.employeeCode,
          finalScore: managerScore,
          grade: bonusCalc.grade,
          approvedBonusVnd,
          status: updated.status,
        },
        headers,
      );

      return { updated, emp, cycle };
    });

    if (result.updated.status === 'FINALIZED') {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        [{ employeeId: result.emp.id, email: result.emp.email }],
        {
          category: 'SYSTEM',
          title: `Kết quả đánh giá KPI (${result.cycle.code}): Xếp loại ${result.updated.grade}`,
          body: `Điểm KPI chính thức của bạn đạt ${result.updated.finalScore}/100 (Xếp loại ${result.updated.grade}, thưởng dự kiến ${Number(result.updated.approvedBonusVnd).toLocaleString('vi-VN')} đ).`,
          actionUrl: '/ess',
          resourceType: 'kpi_evaluations',
          resourceId: result.updated.id,
          sendEmail: false,
        },
      );
    }

    return result.updated;
  }

  async syncEvaluationBonusToPayroll(
    actor: RequestContextActor,
    evaluationId: string,
    body: { periodYear?: number; periodMonth?: number; overrideAmountVnd?: number },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanSyncPayroll(actor, 'kpi_evaluation:sync_payroll');

    const synced = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      // Lock evaluation row FOR UPDATE to prevent concurrent double bonus payout
      await client.query(`SELECT id FROM kpi_evaluations WHERE id = $1 FOR UPDATE`, [evaluationId]);
      const [ev] = await db
        .select()
        .from(kpiEvaluations)
        .where(eq(kpiEvaluations.id, evaluationId))
        .limit(1);
      if (!ev) throw new BadRequestException('Không tìm thấy phiếu đánh giá KPI.');
      this.assertCanSyncPayroll(actor, 'kpi_evaluation:sync_payroll', ev.legalEntityId);
      if (ev.status !== 'FINALIZED') {
        throw new BadRequestException('Chỉ được đẩy thưởng sang bảng lương khi phiếu KPI đã chốt (FINALIZED).');
      }
      if (ev.payrollAdjustmentId) {
        throw new BadRequestException('Thưởng KPI của phiếu này đã được đẩy sang bảng lương trước đó (chống trùng).');
      }

      const [[cycle], [emp]] = await Promise.all([
        db.select().from(kpiCycles).where(eq(kpiCycles.id, ev.cycleId)).limit(1),
        db.select().from(employees).where(eq(employees.id, ev.employeeId)).limit(1),
      ]);
      if (!cycle || !emp) throw new BadRequestException('Thiếu dữ liệu kỳ KPI hoặc nhân viên.');

      const amountVnd =
        body.overrideAmountVnd !== undefined ? body.overrideAmountVnd : Number(ev.approvedBonusVnd ?? 0);
      if (amountVnd <= 0) {
        throw new BadRequestException('Số tiền thưởng KPI phải lớn hơn 0 đ mới có thể đẩy sang bảng lương.');
      }

      const periodYear = body.periodYear ?? cycle.payoutPeriodYear;
      const periodMonth = body.periodMonth ?? cycle.payoutPeriodMonth;

      const [lockedRun] = await db
        .select({ id: payrollRuns.id })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.legalEntityId, ev.legalEntityId),
            eq(payrollRuns.periodYear, periodYear),
            eq(payrollRuns.periodMonth, periodMonth),
            eq(payrollRuns.status, 'LOCKED'),
          ),
        )
        .limit(1);
      if (lockedRun) {
        throw new BadRequestException(
          `Bảng lương T${periodMonth}/${periodYear} đã CHỐT (LOCKED). Vui lòng đẩy thưởng KPI sang kỳ lương tiếp theo.`,
        );
      }

      const [adj] = await db
        .insert(payrollAdjustments)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: ev.legalEntityId,
          employeeId: ev.employeeId,
          periodYear,
          periodMonth,
          adjustmentType: 'BONUS',
          direction: 'ADDITION',
          taxTreatment: 'TAXABLE',
          amountVnd,
          reason: `Thưởng KPI kỳ ${cycle.code} — Xếp loại ${ev.grade ?? 'B'} (${ev.finalScore ?? 0} điểm, hệ số x${ev.bonusMultiplier ?? 1})`,
          status: 'PENDING',
          createdBy: actor.email,
        })
        .returning();

      const [updatedEval] = await db
        .update(kpiEvaluations)
        .set({
          approvedBonusVnd: amountVnd,
          payrollAdjustmentId: adj.id,
          syncedToPayrollAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(kpiEvaluations.id, ev.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'kpi_evaluation:sync_payroll',
        'payroll_adjustments',
        adj.id,
        {
          evaluationId: ev.id,
          employeeCode: emp.employeeCode,
          period: `${periodYear}-${String(periodMonth).padStart(2, '0')}`,
          amountVnd,
        },
        headers,
      );

      return { evaluation: updatedEval, adjustment: adj, emp, periodYear, periodMonth };
    });

    await this.notificationHub.notifyMany(
      actor.enterpriseId,
      [{ employeeId: synced.emp.id, email: synced.emp.email }],
      {
        category: 'PAYROLL',
        title: `Đã ghi nhận thưởng KPI vào kỳ lương T${synced.periodMonth}/${synced.periodYear}`,
        body: `Khoản thưởng KPI ${Number(synced.adjustment.amountVnd).toLocaleString('vi-VN')} đ đã được tự động chuyển sang bảng lương tháng ${synced.periodMonth}/${synced.periodYear}.`,
        actionUrl: '/ess',
        resourceType: 'payroll_adjustments',
        resourceId: synced.adjustment.id,
        sendEmail: false,
      },
    );

    return synced;
  }

  async syncCycleBonusesToPayroll(
    actor: RequestContextActor,
    cycleId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanSyncPayroll(actor, 'kpi_cycle:sync_all_payroll');

    return this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      const [cycle] = await db.select().from(kpiCycles).where(eq(kpiCycles.id, cycleId)).limit(1);
      if (!cycle) throw new BadRequestException('Không tìm thấy kỳ đánh giá KPI.');

      // Lock all eligible evaluations in this cycle FOR UPDATE to guarantee atomic idempotent batch sync
      await client.query(
        `SELECT id FROM kpi_evaluations WHERE cycle_id = $1 AND status = 'FINALIZED' AND payroll_adjustment_id IS NULL FOR UPDATE`,
        [cycle.id],
      );

      const evals = await db
        .select()
        .from(kpiEvaluations)
        .where(eq(kpiEvaluations.cycleId, cycle.id));

      const lockedRuns = await db
        .select({ legalEntityId: payrollRuns.legalEntityId })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.periodYear, cycle.payoutPeriodYear),
            eq(payrollRuns.periodMonth, cycle.payoutPeriodMonth),
            eq(payrollRuns.status, 'LOCKED'),
          ),
        );
      const lockedEntityIds = new Set(lockedRuns.map((r) => r.legalEntityId));

      const isEnterpriseWide =
        actor.isCompanyOwner || actor.role === 'TENANT_ADMIN' || actor.role === 'PLATFORM_ADMIN';

      const eligible = evals.filter(
        (ev) =>
          ev.status === 'FINALIZED' &&
          !ev.payrollAdjustmentId &&
          Number(ev.approvedBonusVnd) > 0 &&
          !lockedEntityIds.has(ev.legalEntityId) &&
          (isEnterpriseWide || actor.allowedLegalEntityIds.includes(ev.legalEntityId)),
      );

      let totalAmountVnd = 0;
      for (const ev of eligible) {
        const amountVnd = Number(ev.approvedBonusVnd);
        const [adj] = await db
          .insert(payrollAdjustments)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: ev.legalEntityId,
            employeeId: ev.employeeId,
            periodYear: cycle.payoutPeriodYear,
            periodMonth: cycle.payoutPeriodMonth,
            adjustmentType: 'BONUS',
            direction: 'ADDITION',
            taxTreatment: 'TAXABLE',
            amountVnd,
            reason: `Thưởng KPI kỳ ${cycle.code} — Xếp loại ${ev.grade ?? 'B'} (${ev.finalScore ?? 0} điểm)`,
            status: 'PENDING',
            createdBy: actor.email,
          })
          .returning();

        await db
          .update(kpiEvaluations)
          .set({
            payrollAdjustmentId: adj.id,
            syncedToPayrollAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(kpiEvaluations.id, ev.id));

        totalAmountVnd += amountVnd;
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'kpi_cycle:sync_all_payroll',
        'kpi_cycles',
        cycle.id,
        { syncedCount: eligible.length, totalAmountVnd },
        headers,
      );

      return {
        cycleId: cycle.id,
        syncedCount: eligible.length,
        totalAmountVnd,
        payoutPeriod: `${cycle.payoutPeriodMonth}/${cycle.payoutPeriodYear}`,
      };
    });
  }

  // -------------------------------------------------------------------------
  // 60-Day Probation Reviews (Closed-Loop Contract Renewal + Vault e-Sign)
  // -------------------------------------------------------------------------
  async createProbationReview(
    actor: RequestContextActor,
    body: { employeeId: string; probationStartDate?: string; probationEndDate?: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePerformance(actor, 'probation_review:create');

    const created = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, body.employeeId))
        .limit(1);
      if (!emp) throw new BadRequestException('Không tìm thấy nhân viên.');
      this.assertCanManageTargetEmployee(
        actor,
        { employeeId: emp.id, legalEntityId: emp.legalEntityId, departmentId: emp.departmentId },
        'probation_review:create',
      );

      const [existingOpen] = await db
        .select({ id: probationReviews.id })
        .from(probationReviews)
        .where(and(eq(probationReviews.employeeId, emp.id), eq(probationReviews.status, 'PENDING_SELF')))
        .limit(1);
      const [existingMgr] = await db
        .select({ id: probationReviews.id })
        .from(probationReviews)
        .where(and(eq(probationReviews.employeeId, emp.id), eq(probationReviews.status, 'PENDING_MANAGER')))
        .limit(1);
      if (existingOpen || existingMgr) {
        throw new BadRequestException('Nhân viên này đang có phiếu đánh giá thử việc chưa hoàn tất.');
      }

      const [latestContract] = await db
        .select()
        .from(employmentContracts)
        .where(eq(employmentContracts.employeeId, emp.id))
        .orderBy(desc(employmentContracts.startDate))
        .limit(1);

      const startDate = body.probationStartDate ?? latestContract?.startDate ?? emp.hireDate;
      const defaultEnd = new Date(new Date(`${startDate}T00:00:00Z`).getTime() + 59 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const endDate = body.probationEndDate ?? latestContract?.endDate ?? defaultEnd;

      const [review] = await db
        .insert(probationReviews)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          employeeId: emp.id,
          probationContractId: latestContract?.id ?? null,
          probationStartDate: startDate,
          probationEndDate: endDate,
          status: 'PENDING_SELF',
          criteriaScoresJson: DEFAULT_PROBATION_CRITERIA,
          proposedContractType: 'FIXED_TERM_12M',
          proposedBaseSalaryVnd: latestContract ? Number(latestContract.baseSalaryVnd) : null,
          proposedInsuranceSalaryVnd: latestContract ? Number(latestContract.insuranceSalaryVnd) : null,
          createdBy: actor.email,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'probation_review:create',
        'probation_reviews',
        review.id,
        { employeeCode: emp.employeeCode, startDate, endDate },
        headers,
      );

      return { review, emp };
    });

    await this.notificationHub.notifyMany(
      actor.enterpriseId,
      [{ employeeId: created.emp.id, email: created.emp.email }],
      {
        category: 'SYSTEM',
        title: 'Mở phiếu đánh giá thử việc 60 ngày',
        body: `${actor.displayName} đã tạo phiếu đánh giá thử việc cho bạn (kết thúc ${created.review.probationEndDate}). Vui lòng vào Không gian của tôi (ESS) để hoàn thành phần tự đánh giá.`,
        actionUrl: '/ess',
        resourceType: 'probation_reviews',
        resourceId: created.review.id,
        sendEmail: true,
      },
    );

    return created.review;
  }

  async submitProbationSelfReview(
    actor: RequestContextActor,
    reviewId: string,
    body: {
      criteriaScores: Array<{ key: string; selfScore: number; comment?: string }>;
      selfReflection: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [review] = await db
        .select()
        .from(probationReviews)
        .where(eq(probationReviews.id, reviewId))
        .limit(1);
      if (!review) throw new BadRequestException('Không tìm thấy phiếu đánh giá thử việc.');

      const isSelf = actor.employeeId && review.employeeId === actor.employeeId;
      if (!isSelf && !this.isHrOrExecutive(actor)) {
        throw new ForbiddenException('Bạn chỉ có thể tự đánh giá phiếu thử việc của chính mình.');
      }
      if (review.status === 'COMPLETED') {
        throw new BadRequestException('Phiếu đánh giá thử việc đã hoàn tất.');
      }

      const patchByKey = new Map(body.criteriaScores.map((c) => [c.key, c]));
      const merged: ProbationCriterionScore[] = (review.criteriaScoresJson ?? DEFAULT_PROBATION_CRITERIA).map(
        (crit) => {
          const patch = patchByKey.get(crit.key);
          return patch
            ? { ...crit, selfScore: patch.selfScore, comment: patch.comment ?? crit.comment }
            : crit;
        },
      );

      const [updated] = await db
        .update(probationReviews)
        .set({
          criteriaScoresJson: merged,
          selfReflection: body.selfReflection,
          status: 'PENDING_MANAGER',
          updatedAt: new Date(),
        })
        .where(eq(probationReviews.id, review.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'probation_review:self_review',
        'probation_reviews',
        review.id,
        {},
        headers,
      );

      return updated;
    });
  }

  async decideProbationReview(
    actor: RequestContextActor,
    reviewId: string,
    body: {
      criteriaScores: Array<{ key: string; managerScore: number; comment?: string }>;
      managerFeedback: string;
      recommendation: ProbationRecommendation;
      proposedContractType?: 'FIXED_TERM_12M' | 'FIXED_TERM_36M' | 'INDEFINITE';
      proposedBaseSalaryVnd?: number;
      proposedInsuranceSalaryVnd?: number;
      autoRenewContract: boolean;
      autoIssueEsignContract: boolean;
      autoSpawnOffboarding: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManagePerformance(actor, 'probation_review:decide');

    const outcome = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      await client.query(`SELECT id FROM probation_reviews WHERE id = $1 FOR UPDATE`, [reviewId]);
      const [review] = await db
        .select()
        .from(probationReviews)
        .where(eq(probationReviews.id, reviewId))
        .limit(1);
      if (!review) throw new BadRequestException('Không tìm thấy phiếu đánh giá thử việc.');
      if (review.status === 'COMPLETED') {
        throw new BadRequestException('Phiếu đánh giá thử việc này đã có quyết định cuối cùng.');
      }

      const [emp] = await db.select().from(employees).where(eq(employees.id, review.employeeId)).limit(1);
      if (!emp) throw new BadRequestException('Không tìm thấy nhân viên.');

      this.assertCanManageTargetEmployee(
        actor,
        { employeeId: emp.id, legalEntityId: emp.legalEntityId, departmentId: emp.departmentId },
        'probation_review:decide',
      );
      if ((body.autoRenewContract || body.autoIssueEsignContract) && !this.isHrOrExecutive(actor)) {
        throw new ForbiddenException(
          'Chỉ HR Admin hoặc Chủ doanh nghiệp mới có quyền tự động chuyển Hợp đồng chính thức và phát hành e-Sign.',
        );
      }

      const [[le], [dept], [currentContract]] = await Promise.all([
        db.select().from(legalEntities).where(eq(legalEntities.id, review.legalEntityId)).limit(1),
        emp.departmentId
          ? db.select().from(departments).where(eq(departments.id, emp.departmentId)).limit(1)
          : Promise.resolve([] as Array<typeof departments.$inferSelect>),
        db
          .select()
          .from(employmentContracts)
          .where(eq(employmentContracts.employeeId, review.employeeId))
          .orderBy(desc(employmentContracts.startDate))
          .limit(1),
      ]);

      const patchByKey = new Map(body.criteriaScores.map((c) => [c.key, c]));
      const merged: ProbationCriterionScore[] = (review.criteriaScoresJson ?? DEFAULT_PROBATION_CRITERIA).map(
        (crit) => {
          const patch = patchByKey.get(crit.key);
          return patch
            ? { ...crit, managerScore: patch.managerScore, comment: patch.comment ?? crit.comment }
            : crit;
        },
      );

      const overallScorePct = computeProbationScorePct(merged);
      const contractType = body.proposedContractType ?? 'FIXED_TERM_12M';
      const officialBaseSalary =
        body.proposedBaseSalaryVnd ?? Number(currentContract?.baseSalaryVnd ?? 12_000_000);
      const officialInsuranceSalary =
        body.proposedInsuranceSalaryVnd ?? Number(currentContract?.insuranceSalaryVnd ?? officialBaseSalary);

      let renewedContractId: string | null = null;
      let issuedEsignEnvelopeId: string | null = null;
      let spawnedChecklistId: string | null = null;

      // 1. PASS_TO_OFFICIAL -> Auto-convert Probation Contract to Official Contract + Optional OTP e-Sign Envelope
      if (body.recommendation === 'PASS_TO_OFFICIAL' && body.autoRenewContract) {
        const dates = computeOfficialContractDates({
          probationEndDateIso: review.probationEndDate,
          contractType,
        });

        if (currentContract) {
          await db
            .update(employmentContracts)
            .set({ status: 'SUPERSEDED' })
            .where(eq(employmentContracts.id, currentContract.id));
        }

        const contractNumber = `HDLD-${emp.employeeCode}-${dates.startDate.replace(/-/g, '')}-${review.id.slice(0, 4).toUpperCase()}`;
        const [newContract] = await db
          .insert(employmentContracts)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: emp.legalEntityId,
            employeeId: emp.id,
            contractNumber,
            contractType,
            startDate: dates.startDate,
            endDate: dates.endDate,
            baseSalaryVnd: officialBaseSalary,
            insuranceSalaryVnd: officialInsuranceSalary,
            taxableAllowanceVnd: Number(currentContract?.taxableAllowanceVnd ?? 0),
            nonTaxableAllowanceVnd: Number(currentContract?.nonTaxableAllowanceVnd ?? 0),
            priorFixedTermCount: contractType === 'INDEFINITE' ? 2 : 0,
            status: 'ACTIVE',
          })
          .returning();

        renewedContractId = newContract.id;

        if (body.autoIssueEsignContract) {
          const [laborTpl] = await db
            .select()
            .from(documentTemplates)
            .where(eq(documentTemplates.category, 'LABOR_CONTRACT'))
            .limit(1);

          const rawBody =
            laborTpl?.bodyTemplate ??
            getDefaultVietnameseDocumentTemplates().find((d) => d.category === 'LABOR_CONTRACT')!.bodyTemplate;

          const renderedBody = renderDocumentTemplate(rawBody, {
            employeeName: `${emp.lastName} ${emp.firstName}`.trim(),
            employeeCode: emp.employeeCode,
            employeeEmail: emp.email,
            nationalId: emp.nationalId,
            phone: emp.phone,
            jobTitle: emp.jobTitle,
            departmentName: dept?.name ?? 'Chưa phân phòng ban',
            legalEntityName: le?.name ?? 'Doanh nghiệp',
            legalEntityTaxCode: le?.taxCode ?? '',
            legalEntityAddress: le?.address ?? 'TP. Hồ Chí Minh, Việt Nam',
            contractType,
            baseSalaryVnd: officialBaseSalary,
            taxableAllowanceVnd: Number(currentContract?.taxableAllowanceVnd ?? 0),
            nonTaxableAllowanceVnd: Number(currentContract?.nonTaxableAllowanceVnd ?? 0),
            hireDate: emp.hireDate,
            effectiveDate: dates.startDate,
          });

          const [envelope] = await db
            .insert(esignEnvelopes)
            .values({
              enterpriseId: actor.enterpriseId,
              legalEntityId: emp.legalEntityId,
              employeeId: emp.id,
              templateId: laborTpl?.id ?? null,
              documentTitle: `Hợp đồng lao động chính thức (${contractNumber}) — ${emp.lastName} ${emp.firstName}`.trim(),
              category: 'LABOR_CONTRACT',
              renderedBody,
              status: 'PENDING_EMPLOYEE_OTP',
              providerCode: 'INTERNAL_OTP',
              employerSignerEmail: actor.email,
              auditTrailJson: [
                {
                  event: 'AUTO_CREATED_FROM_PROBATION_PASS',
                  by: actor.email,
                  at: new Date().toISOString(),
                  probationReviewId: review.id,
                  renewedContractId,
                },
              ],
              createdBy: actor.email,
            })
            .returning();

          issuedEsignEnvelopeId = envelope.id;
        }
      }

      // 2. TERMINATE -> Auto-spawn Offboarding Checklist (IT/HR/Admin/Manager)
      if (body.recommendation === 'TERMINATE' && body.autoSpawnOffboarding) {
        const [checklist] = await db
          .insert(lifecycleChecklists)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: emp.legalEntityId,
            employeeId: emp.id,
            checklistType: 'OFFBOARDING',
            title: `Offboarding không đạt thử việc — ${emp.lastName} ${emp.firstName}`.trim(),
            targetDate: review.probationEndDate,
            status: 'OPEN',
            createdBy: actor.email,
          })
          .returning();

        const defaultTasks = getDefaultChecklistTasks('OFFBOARDING', review.probationEndDate);
        await db.insert(lifecycleChecklistTasks).values(
          defaultTasks.map((t, idx) => ({
            enterpriseId: actor.enterpriseId,
            checklistId: checklist.id,
            ownerTeam: t.ownerTeam,
            title: t.title,
            description: t.description,
            dueDate: review.probationEndDate,
            status: 'TODO',
            sortOrder: idx,
          })),
        );
        spawnedChecklistId = checklist.id;
      }

      const [updated] = await db
        .update(probationReviews)
        .set({
          criteriaScoresJson: merged,
          overallScorePct: String(overallScorePct),
          managerFeedback: body.managerFeedback,
          recommendation: body.recommendation,
          proposedContractType: body.recommendation === 'PASS_TO_OFFICIAL' ? contractType : null,
          proposedBaseSalaryVnd: body.recommendation === 'PASS_TO_OFFICIAL' ? officialBaseSalary : null,
          proposedInsuranceSalaryVnd:
            body.recommendation === 'PASS_TO_OFFICIAL' ? officialInsuranceSalary : null,
          renewedContractId,
          issuedEsignEnvelopeId,
          spawnedChecklistId,
          status: 'COMPLETED',
          decidedBy: actor.email,
          decidedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(probationReviews.id, review.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'probation_review:decide',
        'probation_reviews',
        review.id,
        {
          employeeCode: emp.employeeCode,
          recommendation: body.recommendation,
          overallScorePct,
          renewedContractId,
          issuedEsignEnvelopeId,
          spawnedChecklistId,
        },
        headers,
      );

      return { updated, emp, renewedContractId, issuedEsignEnvelopeId, spawnedChecklistId };
    });

    const title =
      body.recommendation === 'PASS_TO_OFFICIAL'
        ? 'Chúc mừng bạn đã đạt đánh giá thử việc 60 ngày!'
        : body.recommendation === 'EXTEND_PROBATION'
          ? 'Thông báo kết quả đánh giá thử việc (Gia hạn đánh giá)'
          : 'Thông báo kết quả đánh giá thử việc';
    const messageBody =
      body.recommendation === 'PASS_TO_OFFICIAL'
        ? outcome.issuedEsignEnvelopeId
          ? `Bạn đạt ${outcome.updated.overallScorePct}% điểm thử việc và đã được chuyển sang Hợp đồng chính thức. Vui lòng vào ESS để ký điện tử OTP hợp đồng mới.`
          : `Bạn đạt ${outcome.updated.overallScorePct}% điểm thử việc và đã được phê duyệt chuyển sang Hợp đồng chính thức.`
        : `Quản lý đã hoàn tất đánh giá thử việc của bạn (${outcome.updated.overallScorePct}%). Vui lòng xem chi tiết tại ESS.`;

    await this.notificationHub.notifyMany(
      actor.enterpriseId,
      [{ employeeId: outcome.emp.id, email: outcome.emp.email }],
      {
        category: 'SYSTEM',
        title,
        body: messageBody,
        actionUrl: '/ess',
        resourceType: 'probation_reviews',
        resourceId: outcome.updated.id,
        sendEmail: true,
      },
    );

    return outcome.updated;
  }
}
