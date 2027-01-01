import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type {
  ApprovalRequestType,
  AttendancePeriodStatus,
  LeaveCategory,
  RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { EmailQueueService } from '../../../infrastructure/email/email-queue.service';
import {
  approvalRequests,
  attendanceConfirmations,
  attendancePeriods,
  attendanceRecords,
  emailDispatchLogs,
  employees,
  leaveBalances,
  legalEntities,
  workShifts,
} from '../../../infrastructure/db/schema';
import type { QhrmDb } from '../../../infrastructure/db/database.service';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { authorizeAction, getRoleScope } from '../../iam/domain/rbac-policy';
import { evaluateEntitlementCeiling } from '../../iam/domain/entitlement-guard';
import {
  buildPersonalAttendanceEmail,
  evaluateDailyAttendance,
  resolveApprovalChain,
} from '../domain/attendance-and-leave';
import {
  aggregateMonthlyEmployeeAttendance,
  validateAttendancePeriodTransition,
} from '../domain/attendance-period-aggregator';
import {
  classifyWorkDateType,
  evaluateNightOrRotatingShift,
  getVietnamPublicHolidays,
  type NightOrRotatingShiftConfig,
} from '../domain/vn-holidays-and-shifts';
import { AttendanceExcelImporterService } from '../infrastructure/attendance-excel-importer.service';

@Injectable()
export class AttendanceLeaveUseCases {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(EmailQueueService) private readonly emailQueue: EmailQueueService,
    @Inject(AttendanceExcelImporterService) private readonly excelImporter: AttendanceExcelImporterService,
  ) {}

  private async resolveEntityShift(
    db: QhrmDb,
    legalEntityId: string,
  ): Promise<NightOrRotatingShiftConfig & { id: string | null }> {
    const [row] = await db
      .select()
      .from(workShifts)
      .where(eq(workShifts.legalEntityId, legalEntityId))
      .limit(1);

    if (!row) {
      throw new BadRequestException(
        'Pháp nhân chưa cấu hình Ca làm việc (work_shifts). Vui lòng thiết lập ca làm việc trước khi chấm công.',
      );
    }

    return {
      id: row.id,
      code: row.code,
      startTime: row.startTime,
      endTime: row.endTime,
      breakMinutes: row.breakMinutes,
      graceMinutes: row.graceMinutes,
      standardHours: Number(row.standardHours),
      isNightShift: row.isNightShift,
    };
  }

  private resolvePeriod(period?: string): string {
    return period && /^\d{4}-\d{2}$/.test(period) ? period : new Date().toISOString().slice(0, 7);
  }

  private resolveWorkDate(workDate?: string): string {
    return workDate && /^\d{4}-\d{2}-\d{2}$/.test(workDate)
      ? workDate
      : new Date().toISOString().slice(0, 10);
  }

  async getSummary(actor: RequestContextActor, periodParam?: string, workDateParam?: string) {
    const requestedPeriod = periodParam && /^\d{4}-\d{2}$/.test(periodParam) ? periodParam : null;
    const requestedDate = workDateParam && /^\d{4}-\d{2}-\d{2}$/.test(workDateParam) ? workDateParam : null;
    const scope = getRoleScope(actor.role);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allEntities, allAttendance, allApprovals, allBalances, allConfirmations, allEmails] =
        await Promise.all([
          db.select().from(employees),
          db.select().from(legalEntities),
          db.select().from(attendanceRecords).orderBy(desc(attendanceRecords.workDate)).limit(500),
          db.select().from(approvalRequests).orderBy(desc(approvalRequests.createdAt)),
          db.select().from(leaveBalances).orderBy(desc(leaveBalances.year)),
          db.select().from(attendanceConfirmations).orderBy(desc(attendanceConfirmations.period)),
          db
            .select()
            .from(emailDispatchLogs)
            .where(eq(emailDispatchLogs.emailType, 'ATTENDANCE_CONFIRMATION'))
            .orderBy(desc(emailDispatchLogs.sentAt))
            .limit(100),
        ]);

      const activeWorkDate =
        requestedDate ?? allAttendance[0]?.workDate ?? new Date().toISOString().slice(0, 10);
      const activePeriod =
        requestedPeriod ?? allConfirmations[0]?.period ?? new Date().toISOString().slice(0, 7);
      const activeYear = Number(activePeriod.slice(0, 4));

      const scopedEmps = allEmps.filter((e) => {
        if (actor.legalEntityId && e.legalEntityId !== actor.legalEntityId) return false;
        if (scope === 'LEGAL_ENTITY' && !actor.allowedLegalEntityIds.includes(e.legalEntityId)) {
          return false;
        }
        if (scope === 'DEPARTMENT' && actor.departmentId && e.departmentId !== actor.departmentId) {
          return false;
        }
        if (scope === 'SELF' && e.id !== actor.employeeId) return false;
        return true;
      });

      const empMap = new Map(scopedEmps.map((e) => [e.id, e]));
      const leMap = new Map(allEntities.map((le) => [le.id, le]));

      const records = allAttendance
        .filter((a) => a.workDate === activeWorkDate && empMap.has(a.employeeId))
        .map((a) => {
          const emp = empMap.get(a.employeeId)!;
          const le = leMap.get(emp.legalEntityId);
          return {
            ...a,
            workedHours: Number(a.workedHours),
            otWeekdayHours: Number(a.otWeekdayHours),
            otWeekendHours: Number(a.otWeekendHours),
            otHolidayHours: Number(a.otHolidayHours),
            otNightHours: Number(a.otNightHours),
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            jobTitle: emp.jobTitle,
            legalEntityCode: le?.code ?? '',
          };
        });

      const approvals = allApprovals
        .filter((r) => empMap.has(r.employeeId))
        .map((r) => {
          const emp = empMap.get(r.employeeId)!;
          const bal = allBalances.find((b) => b.employeeId === emp.id && b.year === activeYear) ??
            allBalances.find((b) => b.employeeId === emp.id);
          const remaining = bal
            ? Number(bal.entitledDays) +
              Number(bal.seniorityDays) +
              Number(bal.carriedOverDays) -
              Number(bal.usedDays)
            : 12;
          return {
            ...r,
            daysOrHours: Number(r.daysOrHours),
            steps: r.stepsJson,
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            departmentId: emp.departmentId,
            remainingAnnualLeaveDays: remaining,
          };
        });

      const myBalRow =
        allBalances.find((b) => b.employeeId === actor.employeeId && b.year === activeYear) ??
        allBalances.find((b) => b.employeeId === actor.employeeId);
      const myBalance = myBalRow
        ? {
            entitledDays: Number(myBalRow.entitledDays),
            seniorityDays: Number(myBalRow.seniorityDays),
            carriedOverDays: Number(myBalRow.carriedOverDays),
            usedDays: Number(myBalRow.usedDays),
            pendingDays: Number(myBalRow.pendingDays),
          }
        : null;

      const myTodayRow = allAttendance.find(
        (a) => a.employeeId === actor.employeeId && a.workDate === activeWorkDate,
      );
      const myToday = myTodayRow
        ? {
            workDate: myTodayRow.workDate,
            checkInTime: myTodayRow.checkInTime,
            checkOutTime: myTodayRow.checkOutTime,
            workedHours: Number(myTodayRow.workedHours),
            status: myTodayRow.status,
          }
        : null;

      const confirmations = allConfirmations
        .filter((c) => c.period === activePeriod && empMap.has(c.employeeId))
        .map((c) => {
          const emp = empMap.get(c.employeeId)!;
          return {
            ...c,
            workedDays: Number(c.workedDays),
            otHours: Number(c.otHours),
            emailSentAt: c.emailSentAt ? c.emailSentAt.toISOString() : null,
            confirmedAt: c.confirmedAt ? c.confirmedAt.toISOString() : null,
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            email: emp.email,
          };
        });

      const myConfirmation = confirmations.find((c) => c.employeeId === actor.employeeId) ?? null;
      const approvedEarlyLateCount = approvals.filter(
        (a) =>
          (a.requestType === 'EARLY_ARRIVAL' || a.requestType === 'LATE_DEPARTURE') &&
          a.status === 'APPROVED',
      ).length;

      const attendanceEmails = allEmails
        .filter((m) =>
          actor.role === 'EMPLOYEE' ? m.employeeId === actor.employeeId : empMap.has(m.employeeId),
        )
        .map((m) => ({
          id: m.id,
          to: m.recipientEmail,
          subject: m.subject,
          bodyText: m.bodyText,
          status: m.status,
          attempts: m.attempts,
          provider: m.provider,
          sentAt: m.sentAt.toISOString(),
        }));

      return {
        activeWorkDate,
        activePeriod,
        publicHolidays: getVietnamPublicHolidays(activeYear),
        records,
        approvals,
        confirmations,
        myConfirmation,
        attendanceEmails,
        myBalance,
        myToday,
        closeBrief: {
          period: activePeriod,
          totalEmployees: scopedEmps.length,
          anomaliesCount: records.filter(
            (r) => r.status === 'MISSING_CHECKOUT' || r.status === 'LATE',
          ).length,
          pendingApprovalsCount: approvals.filter(
            (a) => a.status === 'PENDING_MANAGER' || a.status === 'PENDING_HR',
          ).length,
          approvedEarlyLateCount,
          confirmedCount: confirmations.filter((c) => c.status === 'CONFIRMED').length,
          claimedCount: confirmations.filter((c) => c.status === 'CLAIMED').length,
        },
      };
    });
  }

  async sendConfirmationEmails(
    actor: RequestContextActor,
    periodParam?: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'attendance:close', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    const queuedJobs = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allConf, allEmps, allEntities] = await Promise.all([
        db.select().from(attendanceConfirmations).orderBy(desc(attendanceConfirmations.period)),
        db.select().from(employees),
        db.select().from(legalEntities),
      ]);
      const period = periodParam ?? allConf[0]?.period ?? this.resolvePeriod();
      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const leMap = new Map(allEntities.map((le) => [le.id, le]));
      const targets = allConf.filter(
        (c) =>
          c.period === period &&
          (!actor.legalEntityId || c.legalEntityId === actor.legalEntityId) &&
          actor.allowedLegalEntityIds.includes(c.legalEntityId),
      );

      const now = new Date();
      const jobs: Array<{
        dispatchLogId: string;
        idempotencyKey: string;
        recipientEmail: string;
        subject: string;
        bodyText: string;
      }> = [];

      for (const conf of targets) {
        const emp = empMap.get(conf.employeeId);
        if (!emp) continue;
        const le = leMap.get(emp.legalEntityId);
        const email = buildPersonalAttendanceEmail({
          employeeCode: emp.employeeCode,
          employeeName: `${emp.lastName} ${emp.firstName}`,
          employeeEmail: emp.email,
          legalEntityName: le?.name ?? 'QHrm',
          period: conf.period,
          workedDays: Number(conf.workedDays),
          lateMinutes: conf.lateMinutes,
          otHours: Number(conf.otHours),
          approvedEarlyLateCount: conf.approvedEarlyLateCount,
        });

        const idempotencyKey = `att:${actor.enterpriseId}:${conf.period}:${emp.id}:${Date.now()}`;

        await db
          .update(attendanceConfirmations)
          .set({ emailSentAt: now })
          .where(eq(attendanceConfirmations.id, conf.id));

        const [logRow] = await db
          .insert(emailDispatchLogs)
          .values({
            enterpriseId: actor.enterpriseId,
            employeeId: emp.id,
            emailType: 'ATTENDANCE_CONFIRMATION',
            idempotencyKey,
            status: 'QUEUED',
            attempts: 0,
            provider: this.emailQueue.getProviderName(),
            recipientEmail: email.to,
            subject: email.subject,
            bodyText: email.bodyText,
            sentAt: now,
            updatedAt: now,
          })
          .returning();

        jobs.push({
          dispatchLogId: logRow.id,
          idempotencyKey,
          recipientEmail: email.to,
          subject: email.subject,
          bodyText: email.bodyText,
        });
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance:send_confirmation_emails',
        'attendance_confirmations',
        null,
        { period, queuedCount: jobs.length },
        headers,
      );

      return { period, jobs, dispatchedAt: now.toISOString() };
    });

    // Dispatch to BullMQ / background worker outside HTTP DB tx
    for (const j of queuedJobs.jobs) {
      await this.emailQueue.enqueue({
        enterpriseId: actor.enterpriseId,
        dispatchLogId: j.dispatchLogId,
        idempotencyKey: j.idempotencyKey,
        emailType: 'ATTENDANCE_CONFIRMATION',
        recipientEmail: j.recipientEmail,
        subject: j.subject,
        bodyText: j.bodyText,
      });
    }

    return {
      sentCount: queuedJobs.jobs.length,
      queuedCount: queuedJobs.jobs.length,
      queueMode: this.emailQueue.isRedisBacked() ? 'bullmq' : 'async-fallback',
      period: queuedJobs.period,
      dispatchedAt: queuedJobs.dispatchedAt,
    };
  }

  async confirmMyAttendance(
    actor: RequestContextActor,
    periodParam?: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const rows = await db
        .select()
        .from(attendanceConfirmations)
        .where(eq(attendanceConfirmations.employeeId, actor.employeeId!))
        .orderBy(desc(attendanceConfirmations.period));
      const conf = periodParam ? rows.find((r) => r.period === periodParam) : rows[0];
      if (!conf) {
        throw new BadRequestException('Không tìm thấy bảng chấm công tháng của bạn.');
      }

      const [updated] = await db
        .update(attendanceConfirmations)
        .set({ status: 'CONFIRMED', confirmedAt: new Date() })
        .where(eq(attendanceConfirmations.id, conf.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance:confirm_self',
        'attendance_confirmations',
        conf.id,
        { period: conf.period },
        headers,
      );
      return updated;
    });
  }

  async claimAttendanceDiscrepancy(
    actor: RequestContextActor,
    body: { workDate: string; period?: string; reason: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const rows = await db
        .select()
        .from(attendanceConfirmations)
        .where(eq(attendanceConfirmations.employeeId, actor.employeeId!))
        .orderBy(desc(attendanceConfirmations.period));
      const conf = body.period ? rows.find((r) => r.period === body.period) : rows[0];
      if (!conf) {
        throw new BadRequestException('Không tìm thấy bảng chấm công tháng của bạn.');
      }

      const [updatedConf] = await db
        .update(attendanceConfirmations)
        .set({ status: 'CLAIMED', claimReason: body.reason })
        .where(eq(attendanceConfirmations.id, conf.id))
        .returning();

      const [req] = await db
        .insert(approvalRequests)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: conf.legalEntityId,
          employeeId: actor.employeeId!,
          requestType: 'ATTENDANCE_CLAIM',
          startDate: body.workDate,
          endDate: body.workDate,
          daysOrHours: '1.00',
          reason: `[Claim chấm công kỳ ${conf.period}] ${body.reason}`,
          status: 'PENDING_MANAGER',
          stepsJson: ['LINE_MANAGER', 'ENTITY_HR_ADMIN'],
          currentStepIndex: 0,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance:claim_discrepancy',
        'approval_requests',
        req.id,
        { workDate: body.workDate, reason: body.reason },
        headers,
      );

      return { confirmation: updatedConf, approvalRequest: req };
    });
  }

  async checkInOut(
    actor: RequestContextActor,
    body: { time?: string; workDate?: string; mode?: 'IN' | 'OUT' },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const snapshot = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
      const entitlement = evaluateEntitlementCeiling({
        snapshot,
        requiredModule: 'ATTENDANCE_LEAVE',
        action: 'attendance:check_in',
        isMutation: true,
        actorRole: actor.role,
        now: new Date(),
      });
      if (!entitlement.allowed) {
        throw new ForbiddenException(entitlement.guidedError);
      }

      const workDate = this.resolveWorkDate(body.workDate);
      const timeStr =
        body.time ??
        new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

      const targetEntityId = actor.legalEntityId ?? actor.allowedLegalEntityIds[0];
      await this.assertPeriodNotClosed(db, targetEntityId, workDate.slice(0, 7));
      const activeShift = await this.resolveEntityShift(db, targetEntityId);

      const [existing] = await db
        .select()
        .from(attendanceRecords)
        .where(
          and(
            eq(attendanceRecords.employeeId, actor.employeeId!),
            eq(attendanceRecords.workDate, workDate),
          ),
        )
        .limit(1);

      if (!existing) {
        const evalResult = evaluateDailyAttendance({
          shift: activeShift,
          checkInTime: timeStr,
          checkOutTime: null,
        });
        const [created] = await db
          .insert(attendanceRecords)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: targetEntityId,
            employeeId: actor.employeeId!,
            workDate,
            shiftId: activeShift.id,
            checkInTime: timeStr,
            checkOutTime: null,
            checkInAt: new Date(),
            workedHours: String(evalResult.workedHours),
            lateMinutes: evalResult.lateMinutes,
            earlyLeaveMinutes: evalResult.earlyLeaveMinutes,
            status: evalResult.status,
            updatedBy: actor.email,
          })
          .returning();
        await this.actorResolver.recordAudit(
          db,
          actor,
          'attendance:check_in',
          'attendance_records',
          created.id,
          { workDate, timeStr, shiftCode: activeShift.code },
          headers,
        );
        return created;
      }

      const evalResult = evaluateNightOrRotatingShift({
        shift: activeShift,
        checkInTime: existing.checkInTime ?? timeStr,
        checkOutTime: body.mode === 'OUT' || existing.checkInTime ? timeStr : null,
      });
      const dateType = classifyWorkDateType(workDate);
      const otExtra = Math.max(0, evalResult.workedHours - activeShift.standardHours);

      const [updated] = await db
        .update(attendanceRecords)
        .set({
          checkOutTime: body.mode === 'OUT' || existing.checkInTime ? timeStr : existing.checkOutTime,
          checkOutAt: new Date(),
          workedHours: String(evalResult.workedHours),
          lateMinutes: evalResult.lateMinutes,
          earlyLeaveMinutes: evalResult.earlyLeaveMinutes,
          otWeekdayHours: dateType === 'WEEKDAY' ? String(otExtra) : existing.otWeekdayHours,
          otWeekendHours: dateType === 'WEEKEND' ? String(evalResult.workedHours) : existing.otWeekendHours,
          otHolidayHours: dateType === 'HOLIDAY' ? String(evalResult.workedHours) : existing.otHolidayHours,
          otNightHours: String(evalResult.nightHours),
          status: evalResult.status,
          updatedBy: actor.email,
        })
        .where(eq(attendanceRecords.id, existing.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance:check_out',
        'attendance_records',
        updated.id,
        { workDate, timeStr, workedHours: evalResult.workedHours, nightHours: evalResult.nightHours },
        headers,
      );
      return updated;
    });
  }

  async submitApprovalRequest(
    actor: RequestContextActor,
    body: {
      requestType: ApprovalRequestType;
      leaveCategory?: LeaveCategory;
      startDate: string;
      endDate: string;
      daysOrHours: number;
      reason: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    if (body.endDate < body.startDate) {
      throw new BadRequestException('Ngày kết thúc không được nhỏ hơn ngày bắt đầu.');
    }

    const requestYear = Number(body.startDate.slice(0, 4));
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const balances = await db
        .select()
        .from(leaveBalances)
        .where(eq(leaveBalances.employeeId, actor.employeeId!))
        .orderBy(desc(leaveBalances.year));
      const bal = balances.find((b) => b.year === requestYear) ?? balances[0];

      const available = bal
        ? Number(bal.entitledDays) +
          Number(bal.seniorityDays) +
          Number(bal.carriedOverDays) -
          Number(bal.usedDays) -
          Number(bal.pendingDays)
        : 12;

      const chain = resolveApprovalChain({
        requestType: body.requestType,
        leaveCategory: body.leaveCategory,
        daysOrHours: Number(body.daysOrHours),
        availableAnnualLeaveDays: available,
      });
      if (!chain.valid) {
        throw new BadRequestException(chain.reason);
      }

      const [req] = await db
        .insert(approvalRequests)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: actor.legalEntityId ?? actor.allowedLegalEntityIds[0],
          employeeId: actor.employeeId!,
          requestType: body.requestType,
          leaveCategory: body.leaveCategory ?? null,
          startDate: body.startDate,
          endDate: body.endDate,
          daysOrHours: String(Number(body.daysOrHours)),
          reason: body.reason,
          status: 'PENDING_MANAGER',
          stepsJson: chain.steps,
          currentStepIndex: 0,
        })
        .returning();

      if (bal && body.requestType === 'LEAVE' && body.leaveCategory === 'ANNUAL_PAID') {
        await db
          .update(leaveBalances)
          .set({ pendingDays: String(Number(bal.pendingDays) + Number(body.daysOrHours)) })
          .where(eq(leaveBalances.id, bal.id));
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'approval_request:submit',
        'approval_requests',
        req.id,
        { requestType: body.requestType, daysOrHours: body.daysOrHours },
        headers,
      );
      return req;
    });
  }

  /**
   * Hardened state-guarded & step-role-checked approval decision:
   * - Rejects re-deciding finalized requests (APPROVED / REJECTED / CANCELLED)
   * - Enforces step owner: PENDING_MANAGER -> LINE_MANAGER/TENANT_ADMIN; PENDING_HR -> ENTITY_HR_ADMIN/TENANT_ADMIN
   */
  async decideApprovalRequest(
    actor: RequestContextActor,
    requestId: string,
    body: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [req] = await db
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
        .limit(1);
      if (!req) {
        throw new BadRequestException('Không tìm thấy đơn yêu cầu.');
      }

      if (req.status !== 'PENDING_MANAGER' && req.status !== 'PENDING_HR') {
        throw new BadRequestException(
          `Đơn đã được xử lý xong (${req.status}), không thể duyệt/từ chối lại.`,
        );
      }

      // Step-level role enforcement
      if (req.status === 'PENDING_HR' && actor.role === 'LINE_MANAGER') {
        throw new ForbiddenException({
          code: 'FORBIDDEN_SCOPE',
          message: 'Bước phê duyệt cấp 2 (PENDING_HR) yêu cầu vai trò ENTITY_HR_ADMIN hoặc TENANT_ADMIN.',
          action: 'leave:approve_hr_step',
          routeTo: 'COMPANY_OWNER',
        });
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, req.employeeId))
        .limit(1);

      const auth = authorizeAction(actor, 'leave:approve', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: req.legalEntityId,
        departmentId: emp?.departmentId ?? null,
      });
      if (!auth.allowed) {
        throw new ForbiddenException(auth.guidedError);
      }

      const reqYear = Number(req.startDate.slice(0, 4));
      const balances = await db
        .select()
        .from(leaveBalances)
        .where(eq(leaveBalances.employeeId, req.employeeId))
        .orderBy(desc(leaveBalances.year));
      const bal = balances.find((b) => b.year === reqYear) ?? balances[0];
      const daysOrHours = Number(req.daysOrHours);

      if (body.decision === 'REJECT') {
        const [rejected] = await db
          .update(approvalRequests)
          .set({
            status: 'REJECTED',
            rejectionReason: body.rejectionReason ?? 'Từ chối theo kế hoạch nhân sự',
          })
          .where(eq(approvalRequests.id, req.id))
          .returning();

        if (bal && req.requestType === 'LEAVE' && req.leaveCategory === 'ANNUAL_PAID') {
          await db
            .update(leaveBalances)
            .set({ pendingDays: String(Math.max(0, Number(bal.pendingDays) - daysOrHours)) })
            .where(eq(leaveBalances.id, bal.id));
        }

        await this.actorResolver.recordAudit(
          db,
          actor,
          'approval_request:reject',
          'approval_requests',
          req.id,
          { reason: body.rejectionReason },
          headers,
        );
        return rejected;
      }

      if (req.status === 'PENDING_MANAGER' && req.stepsJson.length > 1) {
        const [escalated] = await db
          .update(approvalRequests)
          .set({
            managerDecidedBy: actor.email,
            currentStepIndex: 1,
            status: 'PENDING_HR',
          })
          .where(eq(approvalRequests.id, req.id))
          .returning();

        await this.actorResolver.recordAudit(
          db,
          actor,
          'approval_request:manager_approve',
          'approval_requests',
          req.id,
          {},
          headers,
        );
        return escalated;
      }

      const [approved] = await db
        .update(approvalRequests)
        .set({
          status: 'APPROVED',
          managerDecidedBy: req.status === 'PENDING_MANAGER' ? actor.email : req.managerDecidedBy,
          hrDecidedBy: req.status === 'PENDING_HR' ? actor.email : req.hrDecidedBy,
        })
        .where(eq(approvalRequests.id, req.id))
        .returning();

      if (bal && req.requestType === 'LEAVE' && req.leaveCategory === 'ANNUAL_PAID') {
        await db
          .update(leaveBalances)
          .set({
            pendingDays: String(Math.max(0, Number(bal.pendingDays) - daysOrHours)),
            usedDays: String(Number(bal.usedDays) + daysOrHours),
          })
          .where(eq(leaveBalances.id, bal.id));
      }

      const period = req.startDate.slice(0, 7);
      if (req.requestType === 'EARLY_ARRIVAL' || req.requestType === 'LATE_DEPARTURE') {
        const [conf] = await db
          .select()
          .from(attendanceConfirmations)
          .where(
            and(
              eq(attendanceConfirmations.employeeId, req.employeeId),
              eq(attendanceConfirmations.period, period),
            ),
          )
          .limit(1);
        if (conf) {
          await db
            .update(attendanceConfirmations)
            .set({ approvedEarlyLateCount: conf.approvedEarlyLateCount + 1 })
            .where(eq(attendanceConfirmations.id, conf.id));
        }
      }

      if (req.requestType === 'ATTENDANCE_CLAIM') {
        await db
          .update(attendanceConfirmations)
          .set({ status: 'RESOLVED' })
          .where(
            and(
              eq(attendanceConfirmations.employeeId, req.employeeId),
              eq(attendanceConfirmations.period, period),
            ),
          );
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'approval_request:approve',
        'approval_requests',
        req.id,
        { requestType: req.requestType },
        headers,
      );
      return approved;
    });
  }

  async importAttendanceExcel(
    actor: RequestContextActor,
    body: {
      fileName: string;
      contentBase64: string;
      vendor?: 'ZKTECO' | 'HIKVISION' | 'RONALD_JACK' | 'GENERIC';
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'attendance:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    const parsed = await this.excelImporter.parseAttendanceWorkbook(
      Buffer.from(body.contentBase64, 'base64'),
      body.vendor ?? 'GENERIC',
    );

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const allEmps = await db.select().from(employees);
      const byCode = new Map(allEmps.map((e) => [e.employeeCode.toUpperCase(), e]));
      const errors = [...parsed.errors];
      let importedCount = 0;

      for (const row of parsed.rows) {
        const emp = byCode.get(row.employeeCode);
        if (!emp) {
          errors.push({ rowNumber: row.rowNumber, message: `Không tìm thấy mã NV ${row.employeeCode}.` });
          continue;
        }
        if (!actor.allowedLegalEntityIds.includes(emp.legalEntityId)) {
          errors.push({ rowNumber: row.rowNumber, message: `Không có quyền nhập công cho Pháp nhân của ${row.employeeCode}.` });
          continue;
        }
        const [closedPeriod] = await db
          .select({ status: attendancePeriods.status })
          .from(attendancePeriods)
          .where(
            and(
              eq(attendancePeriods.legalEntityId, emp.legalEntityId),
              eq(attendancePeriods.period, row.workDate.slice(0, 7)),
            ),
          )
          .limit(1);
        if (closedPeriod?.status === 'CLOSED') {
          errors.push({
            rowNumber: row.rowNumber,
            message: `Kỳ chấm công ${row.workDate.slice(0, 7)} đã chốt (CLOSED), không thể ghi đè dữ liệu.`,
          });
          continue;
        }

        const shift = await this.resolveEntityShift(db, emp.legalEntityId);
        const evalRes = evaluateNightOrRotatingShift({
          shift,
          checkInTime: row.checkInTime,
          checkOutTime: row.checkOutTime,
        });
        const dateType = classifyWorkDateType(row.workDate);
        const otWeekday = dateType === 'WEEKDAY' ? Math.max(0, evalRes.workedHours - shift.standardHours) : 0;
        const otWeekend = dateType === 'WEEKEND' ? evalRes.workedHours : 0;
        const otHoliday = dateType === 'HOLIDAY' ? evalRes.workedHours : 0;

        await db
          .insert(attendanceRecords)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: emp.legalEntityId,
            employeeId: emp.id,
            workDate: row.workDate,
            checkInTime: row.checkInTime,
            checkOutTime: row.checkOutTime,
            workedHours: String(evalRes.workedHours),
            lateMinutes: evalRes.lateMinutes,
            earlyLeaveMinutes: evalRes.earlyLeaveMinutes,
            otWeekdayHours: String(otWeekday),
            otWeekendHours: String(otWeekend),
            otHolidayHours: String(otHoliday),
            otNightHours: String(evalRes.nightHours),
            status: evalRes.status,
            note: `Imported from ${parsed.vendor} (${body.fileName})`,
            updatedBy: actor.email,
          })
          .onConflictDoUpdate({
            target: [attendanceRecords.enterpriseId, attendanceRecords.employeeId, attendanceRecords.workDate],
            set: {
              checkInTime: row.checkInTime,
              checkOutTime: row.checkOutTime,
              workedHours: String(evalRes.workedHours),
              lateMinutes: evalRes.lateMinutes,
              earlyLeaveMinutes: evalRes.earlyLeaveMinutes,
              otWeekdayHours: String(otWeekday),
              otWeekendHours: String(otWeekend),
              otHolidayHours: String(otHoliday),
              otNightHours: String(evalRes.nightHours),
              status: evalRes.status,
              note: `Imported from ${parsed.vendor} (${body.fileName})`,
              updatedBy: actor.email,
            },
          });
        importedCount += 1;
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance:import_excel',
        'attendance_records',
        null,
        { vendor: parsed.vendor, fileName: body.fileName, importedCount, errorCount: errors.length },
        headers,
      );

      return { vendor: parsed.vendor, importedCount, errorCount: errors.length, errors };
    });
  }

  // ============================================================================
  // Phase B: Work Shifts CRUD & Monthly Attendance Period Aggregation / Close
  // ============================================================================

  private async assertPeriodNotClosed(db: QhrmDb, legalEntityId: string, period: string): Promise<void> {
    const [existing] = await db
      .select({ status: attendancePeriods.status })
      .from(attendancePeriods)
      .where(and(eq(attendancePeriods.legalEntityId, legalEntityId), eq(attendancePeriods.period, period)))
      .limit(1);
    if (existing?.status === 'CLOSED') {
      throw new BadRequestException(
        `Kỳ chấm công ${period} của Pháp nhân này đã chốt (CLOSED). Vui lòng Mở lại kỳ công (Reopen) có ghi lý do nếu cần điều chỉnh.`,
      );
    }
  }

  async listShifts(actor: RequestContextActor, legalEntityId?: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allShifts, allEntities] = await Promise.all([
        db.select().from(workShifts).orderBy(workShifts.code),
        db.select().from(legalEntities),
      ]);
      const leMap = new Map(allEntities.map((le) => [le.id, le]));

      return allShifts
        .filter((s) => {
          if (legalEntityId && legalEntityId !== 'ALL' && s.legalEntityId !== legalEntityId) return false;
          if (actor.legalEntityId && s.legalEntityId !== actor.legalEntityId) return false;
          return actor.allowedLegalEntityIds.includes(s.legalEntityId);
        })
        .map((s) => ({
          ...s,
          standardHours: Number(s.standardHours),
          nightPremiumRate: Number(s.nightPremiumRate),
          legalEntityCode: leMap.get(s.legalEntityId)?.code ?? '',
          legalEntityName: leMap.get(s.legalEntityId)?.name ?? '',
        }));
    });
  }

  async createShift(
    actor: RequestContextActor,
    body: {
      legalEntityId: string;
      code: string;
      name: string;
      startTime: string;
      endTime: string;
      breakMinutes: number;
      graceMinutes: number;
      standardHours: number;
      isNightShift: boolean;
      isRotating: boolean;
      nightStartTime: string;
      nightEndTime: string;
      nightPremiumRate: number;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'attendance:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const code = body.code.trim().toUpperCase();
      const [dup] = await db
        .select({ id: workShifts.id })
        .from(workShifts)
        .where(and(eq(workShifts.legalEntityId, body.legalEntityId), eq(workShifts.code, code)))
        .limit(1);
      if (dup) {
        throw new BadRequestException(`Mã ca làm việc "${code}" đã tồn tại trong Pháp nhân này.`);
      }

      const [created] = await db
        .insert(workShifts)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          code,
          name: body.name.trim(),
          startTime: body.startTime,
          endTime: body.endTime,
          breakMinutes: body.breakMinutes,
          graceMinutes: body.graceMinutes,
          standardHours: body.standardHours.toFixed(2),
          isNightShift: body.isNightShift,
          isRotating: body.isRotating,
          nightStartTime: body.nightStartTime,
          nightEndTime: body.nightEndTime,
          nightPremiumRate: body.nightPremiumRate.toFixed(2),
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'work_shift:create',
        'work_shifts',
        created.id,
        { code: created.code, legalEntityId: created.legalEntityId },
        headers,
      );
      return {
        ...created,
        standardHours: Number(created.standardHours),
        nightPremiumRate: Number(created.nightPremiumRate),
      };
    });
  }

  async updateShift(
    actor: RequestContextActor,
    shiftId: string,
    body: Partial<{
      code: string;
      name: string;
      startTime: string;
      endTime: string;
      breakMinutes: number;
      graceMinutes: number;
      standardHours: number;
      isNightShift: boolean;
      isRotating: boolean;
      nightStartTime: string;
      nightEndTime: string;
      nightPremiumRate: number;
    }>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db.select().from(workShifts).where(eq(workShifts.id, shiftId)).limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy ca làm việc.');

      const auth = authorizeAction(actor, 'attendance:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: existing.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const [updated] = await db
        .update(workShifts)
        .set({
          code: body.code ? body.code.trim().toUpperCase() : existing.code,
          name: body.name ? body.name.trim() : existing.name,
          startTime: body.startTime ?? existing.startTime,
          endTime: body.endTime ?? existing.endTime,
          breakMinutes: body.breakMinutes ?? existing.breakMinutes,
          graceMinutes: body.graceMinutes ?? existing.graceMinutes,
          standardHours:
            typeof body.standardHours === 'number'
              ? body.standardHours.toFixed(2)
              : existing.standardHours,
          isNightShift: body.isNightShift ?? existing.isNightShift,
          isRotating: body.isRotating ?? existing.isRotating,
          nightStartTime: body.nightStartTime ?? existing.nightStartTime,
          nightEndTime: body.nightEndTime ?? existing.nightEndTime,
          nightPremiumRate:
            typeof body.nightPremiumRate === 'number'
              ? body.nightPremiumRate.toFixed(2)
              : existing.nightPremiumRate,
        })
        .where(eq(workShifts.id, shiftId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'work_shift:update',
        'work_shifts',
        updated.id,
        { code: updated.code },
        headers,
      );
      return {
        ...updated,
        standardHours: Number(updated.standardHours),
        nightPremiumRate: Number(updated.nightPremiumRate),
      };
    });
  }

  async deleteShift(
    actor: RequestContextActor,
    shiftId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db.select().from(workShifts).where(eq(workShifts.id, shiftId)).limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy ca làm việc.');

      const auth = authorizeAction(actor, 'attendance:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: existing.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const entityShifts = await db
        .select({ id: workShifts.id })
        .from(workShifts)
        .where(eq(workShifts.legalEntityId, existing.legalEntityId));
      if (entityShifts.length <= 1) {
        throw new BadRequestException(
          'Mỗi Pháp nhân phải có ít nhất 1 ca làm việc để chấm công. Không thể xóa ca cuối cùng.',
        );
      }

      const [usedRecord] = await db
        .select({ id: attendanceRecords.id })
        .from(attendanceRecords)
        .where(eq(attendanceRecords.shiftId, shiftId))
        .limit(1);
      if (usedRecord) {
        throw new BadRequestException('Ca làm việc đã được gắn vào lịch sử chấm công, không thể xóa.');
      }

      await db.delete(workShifts).where(eq(workShifts.id, shiftId));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'work_shift:delete',
        'work_shifts',
        shiftId,
        { code: existing.code },
        headers,
      );
      return { deleted: true, id: shiftId };
    });
  }

  async listAttendancePeriods(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rows, allEntities] = await Promise.all([
        db.select().from(attendancePeriods).orderBy(desc(attendancePeriods.period)),
        db.select().from(legalEntities),
      ]);
      const leMap = new Map(allEntities.map((le) => [le.id, le]));

      return rows
        .filter(
          (p) =>
            (!actor.legalEntityId || p.legalEntityId === actor.legalEntityId) &&
            actor.allowedLegalEntityIds.includes(p.legalEntityId),
        )
        .map((p) => ({
          ...p,
          aggregatedAt: p.aggregatedAt ? p.aggregatedAt.toISOString() : null,
          closedAt: p.closedAt ? p.closedAt.toISOString() : null,
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
          legalEntityCode: leMap.get(p.legalEntityId)?.code ?? '',
          legalEntityName: leMap.get(p.legalEntityId)?.name ?? '',
        }));
    });
  }

  /**
   * Real monthly attendance aggregation:
   * Rolls up every active employee's `attendance_records` and approved `approval_requests`
   * in the target `YYYY-MM` period into `attendance_confirmations` + `attendance_periods`.
   */
  async aggregateAttendancePeriod(
    actor: RequestContextActor,
    body: { legalEntityId: string; period: string; standardWorkDays: number },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'attendance:close', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.assertPeriodNotClosed(db, body.legalEntityId, body.period);
      const activeShift = await this.resolveEntityShift(db, body.legalEntityId);

      const [entityEmps, allRecords, allApprovals, existingConfs, [existingPeriod]] = await Promise.all([
        db
          .select()
          .from(employees)
          .where(and(eq(employees.legalEntityId, body.legalEntityId), eq(employees.status, 'ACTIVE'))),
        db
          .select()
          .from(attendanceRecords)
          .where(eq(attendanceRecords.legalEntityId, body.legalEntityId)),
        db
          .select()
          .from(approvalRequests)
          .where(eq(approvalRequests.legalEntityId, body.legalEntityId)),
        db
          .select()
          .from(attendanceConfirmations)
          .where(
            and(
              eq(attendanceConfirmations.legalEntityId, body.legalEntityId),
              eq(attendanceConfirmations.period, body.period),
            ),
          ),
        db
          .select()
          .from(attendancePeriods)
          .where(
            and(
              eq(attendancePeriods.legalEntityId, body.legalEntityId),
              eq(attendancePeriods.period, body.period),
            ),
          )
          .limit(1),
      ]);

      const confMap = new Map(existingConfs.map((c) => [c.employeeId, c]));
      const now = new Date();
      let aggregatedEmployees = 0;

      for (const emp of entityEmps) {
        const empRecords = allRecords
          .filter((r) => r.employeeId === emp.id && r.workDate.startsWith(body.period))
          .map((r) => ({
            workDate: r.workDate,
            workedHours: Number(r.workedHours),
            lateMinutes: r.lateMinutes,
            otWeekdayHours: Number(r.otWeekdayHours),
            otWeekendHours: Number(r.otWeekendHours),
            otHolidayHours: Number(r.otHolidayHours),
            status: r.status,
          }));

        const empApprovals = allApprovals
          .filter((a) => a.employeeId === emp.id && a.startDate.startsWith(body.period))
          .map((a) => ({
            requestType: a.requestType,
            leaveCategory: a.leaveCategory,
            startDate: a.startDate,
            daysOrHours: Number(a.daysOrHours),
            status: a.status,
          }));

        const agg = aggregateMonthlyEmployeeAttendance({
          period: body.period,
          standardShiftHours: activeShift.standardHours,
          dailyRecords: empRecords,
          approvals: empApprovals,
        });

        const existingConf = confMap.get(emp.id);
        if (existingConf) {
          await db
            .update(attendanceConfirmations)
            .set({
              workedDays: agg.workedDays.toFixed(2),
              paidLeaveDays: agg.paidLeaveDays.toFixed(2),
              lateMinutes: agg.lateMinutes,
              otHours: agg.otHours.toFixed(2),
              approvedEarlyLateCount: agg.approvedEarlyLateCount,
            })
            .where(eq(attendanceConfirmations.id, existingConf.id));
        } else {
          await db.insert(attendanceConfirmations).values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: body.legalEntityId,
            employeeId: emp.id,
            period: body.period,
            workedDays: agg.workedDays.toFixed(2),
            paidLeaveDays: agg.paidLeaveDays.toFixed(2),
            lateMinutes: agg.lateMinutes,
            otHours: agg.otHours.toFixed(2),
            approvedEarlyLateCount: agg.approvedEarlyLateCount,
            status: 'PENDING_CONFIRMATION',
          });
        }
        aggregatedEmployees += 1;
      }

      let periodRow;
      if (existingPeriod) {
        const [updated] = await db
          .update(attendancePeriods)
          .set({
            standardWorkDays: body.standardWorkDays,
            aggregatedAt: now,
            updatedAt: now,
          })
          .where(eq(attendancePeriods.id, existingPeriod.id))
          .returning();
        periodRow = updated;
      } else {
        const [inserted] = await db
          .insert(attendancePeriods)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: body.legalEntityId,
            period: body.period,
            status: 'OPEN',
            standardWorkDays: body.standardWorkDays,
            aggregatedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        periodRow = inserted;
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance_period:aggregate',
        'attendance_periods',
        periodRow.id,
        { period: body.period, legalEntityId: body.legalEntityId, aggregatedEmployees },
        headers,
      );

      return { period: periodRow, aggregatedEmployees };
    });
  }

  async closeAttendancePeriod(
    actor: RequestContextActor,
    periodId: string,
    body: { allowPendingOverride?: boolean },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [periodRow] = await db
        .select()
        .from(attendancePeriods)
        .where(eq(attendancePeriods.id, periodId))
        .limit(1);
      if (!periodRow) throw new BadRequestException('Không tìm thấy kỳ chấm công.');

      const auth = authorizeAction(actor, 'attendance:close', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: periodRow.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const [confs, approvals] = await Promise.all([
        db
          .select()
          .from(attendanceConfirmations)
          .where(
            and(
              eq(attendanceConfirmations.legalEntityId, periodRow.legalEntityId),
              eq(attendanceConfirmations.period, periodRow.period),
            ),
          ),
        db
          .select()
          .from(approvalRequests)
          .where(eq(approvalRequests.legalEntityId, periodRow.legalEntityId)),
      ]);

      const unresolvedClaimsCount = confs.filter((c) => c.status === 'CLAIMED').length;
      const pendingApprovalsCount = approvals.filter(
        (a) =>
          a.startDate.startsWith(periodRow.period) &&
          (a.status === 'PENDING_MANAGER' || a.status === 'PENDING_HR'),
      ).length;

      const decision = validateAttendancePeriodTransition({
        currentStatus: periodRow.status as AttendancePeriodStatus,
        targetStatus: 'CLOSED',
        unresolvedClaimsCount,
        pendingApprovalsCount,
        allowPendingOverride: body.allowPendingOverride,
      });
      if (!decision.allowed) throw new BadRequestException(decision.reason);

      const now = new Date();
      const [closed] = await db
        .update(attendancePeriods)
        .set({
          status: 'CLOSED',
          closedAt: now,
          closedBy: actor.email,
          updatedAt: now,
        })
        .where(eq(attendancePeriods.id, periodId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance_period:close',
        'attendance_periods',
        closed.id,
        {
          period: closed.period,
          unresolvedClaimsCount,
          pendingApprovalsCount,
          allowPendingOverride: Boolean(body.allowPendingOverride),
        },
        headers,
      );

      return closed;
    });
  }

  async reopenAttendancePeriod(
    actor: RequestContextActor,
    periodId: string,
    body: { reason: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [periodRow] = await db
        .select()
        .from(attendancePeriods)
        .where(eq(attendancePeriods.id, periodId))
        .limit(1);
      if (!periodRow) throw new BadRequestException('Không tìm thấy kỳ chấm công.');

      const auth = authorizeAction(actor, 'attendance:close', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: periodRow.legalEntityId,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const decision = validateAttendancePeriodTransition({
        currentStatus: periodRow.status as AttendancePeriodStatus,
        targetStatus: 'REOPENED',
        unresolvedClaimsCount: 0,
        pendingApprovalsCount: 0,
      });
      if (!decision.allowed) throw new BadRequestException(decision.reason);

      const now = new Date();
      const [reopened] = await db
        .update(attendancePeriods)
        .set({
          status: 'REOPENED',
          reopenedReason: body.reason.trim(),
          updatedAt: now,
        })
        .where(eq(attendancePeriods.id, periodId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance_period:reopen',
        'attendance_periods',
        reopened.id,
        { period: reopened.period, reason: body.reason.trim() },
        headers,
      );

      return reopened;
    });
  }
}
