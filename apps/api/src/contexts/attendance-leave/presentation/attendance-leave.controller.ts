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
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type { ApprovalRequestType, LeaveCategory } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import {
  approvalRequests,
  attendanceConfirmations,
  attendanceRecords,
  emailDispatchLogs,
  employees,
  leaveBalances,
  legalEntities,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { authorizeAction } from '../../iam/domain/rbac-policy';
import { evaluateEntitlementCeiling } from '../../iam/domain/entitlement-guard';
import {
  buildPersonalAttendanceEmail,
  evaluateDailyAttendance,
  resolveApprovalChain,
} from '../domain/attendance-and-leave';

const STANDARD_SHIFT = {
  startTime: '08:00',
  endTime: '17:00',
  breakMinutes: 60,
  graceMinutes: 15,
  standardHours: 8,
};

@Controller('api/v1/attendance-leave')
export class AttendanceLeaveController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
  ) {}

  @Get('summary')
  async getSummary(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allEntities, allAttendance, allApprovals, allBalances, allConfirmations, allEmails] =
        await Promise.all([
          db.select().from(employees),
          db.select().from(legalEntities),
          db.select().from(attendanceRecords).where(eq(attendanceRecords.workDate, '2026-12-31')),
          db.select().from(approvalRequests).orderBy(desc(approvalRequests.createdAt)),
          db.select().from(leaveBalances).where(eq(leaveBalances.year, 2026)),
          db.select().from(attendanceConfirmations).where(eq(attendanceConfirmations.period, '2026-12')),
          db
            .select()
            .from(emailDispatchLogs)
            .where(eq(emailDispatchLogs.emailType, 'ATTENDANCE_CONFIRMATION'))
            .orderBy(desc(emailDispatchLogs.sentAt)),
        ]);

      const scopedEmps = allEmps.filter(
        (e) => !actor.legalEntityId || e.legalEntityId === actor.legalEntityId,
      );
      const empMap = new Map(scopedEmps.map((e) => [e.id, e]));
      const leMap = new Map(allEntities.map((le) => [le.id, le]));

      const records = allAttendance
        .filter((a) => empMap.has(a.employeeId))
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
          const bal = allBalances.find((b) => b.employeeId === emp.id);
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

      const myBalRow = allBalances.find((b) => b.employeeId === actor.employeeId);
      const myBalance = myBalRow
        ? {
            entitledDays: Number(myBalRow.entitledDays),
            seniorityDays: Number(myBalRow.seniorityDays),
            carriedOverDays: Number(myBalRow.carriedOverDays),
            usedDays: Number(myBalRow.usedDays),
            pendingDays: Number(myBalRow.pendingDays),
          }
        : null;

      const myTodayRow = allAttendance.find((a) => a.employeeId === actor.employeeId);
      const myToday = myTodayRow
        ? {
            checkInTime: myTodayRow.checkInTime,
            checkOutTime: myTodayRow.checkOutTime,
            workedHours: Number(myTodayRow.workedHours),
            status: myTodayRow.status,
          }
        : null;

      const confirmations = allConfirmations
        .filter((c) => empMap.has(c.employeeId))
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
          sentAt: m.sentAt.toISOString(),
        }));

      return {
        records,
        approvals,
        confirmations,
        myConfirmation,
        attendanceEmails,
        myBalance,
        myToday,
        closeBrief: {
          period: '2026-12',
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

  @Post('send-confirmation-emails')
  async sendAttendanceConfirmationEmails(
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    const auth = authorizeAction(actor, 'attendance:close', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allConf, allEmps, allEntities] = await Promise.all([
        db.select().from(attendanceConfirmations).where(eq(attendanceConfirmations.period, '2026-12')),
        db.select().from(employees),
        db.select().from(legalEntities),
      ]);

      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const leMap = new Map(allEntities.map((le) => [le.id, le]));
      const targets = allConf.filter(
        (c) => !actor.legalEntityId || c.legalEntityId === actor.legalEntityId,
      );

      const now = new Date();
      let sentCount = 0;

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

        await db
          .update(attendanceConfirmations)
          .set({ emailSentAt: now })
          .where(eq(attendanceConfirmations.id, conf.id));

        await db.insert(emailDispatchLogs).values({
          enterpriseId: actor.enterpriseId,
          employeeId: emp.id,
          emailType: 'ATTENDANCE_CONFIRMATION',
          recipientEmail: email.to,
          subject: email.subject,
          bodyText: email.bodyText,
          sentAt: now,
        });
        sentCount += 1;
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance:send_confirmation_emails',
        'attendance_confirmations',
        null,
        { period: '2026-12', sentCount },
      );

      return { sentCount, period: '2026-12', dispatchedAt: now.toISOString() };
    });
  }

  @Post('confirm')
  async confirmMyAttendance(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [conf] = await db
        .select()
        .from(attendanceConfirmations)
        .where(
          and(
            eq(attendanceConfirmations.employeeId, actor.employeeId!),
            eq(attendanceConfirmations.period, '2026-12'),
          ),
        )
        .limit(1);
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
      );
      return updated;
    });
  }

  @Post('claim')
  async claimAttendanceDiscrepancy(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: { workDate: string; reason: string },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [conf] = await db
        .select()
        .from(attendanceConfirmations)
        .where(
          and(
            eq(attendanceConfirmations.employeeId, actor.employeeId!),
            eq(attendanceConfirmations.period, '2026-12'),
          ),
        )
        .limit(1);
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
          startDate: body.workDate || '2026-12-31',
          endDate: body.workDate || '2026-12-31',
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
      );

      return { confirmation: updatedConf, approvalRequest: req };
    });
  }

  @Post('check-in')
  async checkIn(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: { time?: string; mode?: 'IN' | 'OUT' },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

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

      const workDate = '2026-12-31';
      const timeStr =
        body.time ??
        new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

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
          shift: STANDARD_SHIFT,
          checkInTime: timeStr,
          checkOutTime: null,
        });
        const [created] = await db
          .insert(attendanceRecords)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: actor.legalEntityId ?? actor.allowedLegalEntityIds[0],
            employeeId: actor.employeeId!,
            workDate,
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
        return created;
      }

      const evalResult = evaluateDailyAttendance({
        shift: STANDARD_SHIFT,
        checkInTime: existing.checkInTime ?? timeStr,
        checkOutTime: body.mode === 'OUT' || existing.checkInTime ? timeStr : null,
      });
      const [updated] = await db
        .update(attendanceRecords)
        .set({
          checkOutTime: body.mode === 'OUT' || existing.checkInTime ? timeStr : existing.checkOutTime,
          checkOutAt: new Date(),
          workedHours: String(evalResult.workedHours),
          lateMinutes: evalResult.lateMinutes,
          earlyLeaveMinutes: evalResult.earlyLeaveMinutes,
          status: evalResult.status,
          updatedBy: actor.email,
        })
        .where(eq(attendanceRecords.id, existing.id))
        .returning();
      return updated;
    });
  }

  @Post('requests')
  async submitRequest(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body()
    body: {
      requestType: ApprovalRequestType;
      leaveCategory?: LeaveCategory;
      startDate: string;
      endDate: string;
      daysOrHours: number;
      reason: string;
    },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [bal] = await db
        .select()
        .from(leaveBalances)
        .where(and(eq(leaveBalances.employeeId, actor.employeeId!), eq(leaveBalances.year, 2026)))
        .limit(1);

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

      await this.actorResolver.recordAudit(db, actor, 'approval_request:submit', 'approval_requests', req.id, {
        requestType: body.requestType,
        daysOrHours: body.daysOrHours,
      });
      return req;
    });
  }

  @Post('requests/:id/decide')
  async decideRequest(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() body: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [req] = await db
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, id))
        .limit(1);
      if (!req) {
        throw new BadRequestException('Không tìm thấy đơn yêu cầu.');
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

      const [bal] = await db
        .select()
        .from(leaveBalances)
        .where(and(eq(leaveBalances.employeeId, req.employeeId), eq(leaveBalances.year, 2026)))
        .limit(1);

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

        await this.actorResolver.recordAudit(db, actor, 'approval_request:reject', 'approval_requests', req.id, {
          reason: body.rejectionReason,
        });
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

        await this.actorResolver.recordAudit(db, actor, 'approval_request:manager_approve', 'approval_requests', req.id);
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

      if (req.requestType === 'EARLY_ARRIVAL' || req.requestType === 'LATE_DEPARTURE') {
        const [conf] = await db
          .select()
          .from(attendanceConfirmations)
          .where(
            and(
              eq(attendanceConfirmations.employeeId, req.employeeId),
              eq(attendanceConfirmations.period, '2026-12'),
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
              eq(attendanceConfirmations.period, '2026-12'),
            ),
          );
      }

      await this.actorResolver.recordAudit(db, actor, 'approval_request:approve', 'approval_requests', req.id, {
        requestType: req.requestType,
      });
      return approved;
    });
  }
}
