import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type {
  ApprovalDecisionEntry,
  ApprovalRequestType,
  AttendancePeriodStatus,
  LeaveCategory,
  RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { EmailQueueService } from '../../../infrastructure/email/email-queue.service';
import { NotificationHubService } from '../../../infrastructure/notifications/notification-hub.service';
import {
  approvalRequests,
  approvalWorkflowRules,
  attendanceConfirmations,
  attendancePeriods,
  attendanceRecords,
  emailDispatchLogs,
  employees,
  leaveBalances,
  legalEntities,
  shiftRosterAssignments,
  workLocations,
  workShifts,
} from '../../../infrastructure/db/schema';
import type { QhrmDb } from '../../../infrastructure/db/database.service';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { authorizeAction, getRoleScope } from '../../iam/domain/rbac-policy';
import { evaluateEntitlementCeiling } from '../../iam/domain/entitlement-guard';
import {
  buildPersonalAttendanceEmail,
  evaluateDailyAttendance,
} from '../domain/attendance-and-leave';
import {
  advanceApprovalWorkflow,
  evaluateApprovalWorkflow,
  normalizeWorkflowSteps,
} from '../domain/approval-workflow-engine';
import { verifyCheckInLocation } from '../domain/mobile-geofence';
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
    @Inject(NotificationHubService) private readonly notificationHub: NotificationHubService,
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
      const [myTodayRoster] = actor.employeeId
        ? await db
            .select()
            .from(shiftRosterAssignments)
            .where(
              and(
                eq(shiftRosterAssignments.employeeId, actor.employeeId),
                eq(shiftRosterAssignments.workDate, activeWorkDate),
              ),
            )
            .limit(1)
        : [];
      const [myRosterShift] = myTodayRoster
        ? await db.select().from(workShifts).where(eq(workShifts.id, myTodayRoster.shiftId)).limit(1)
        : [];
      const myToday = myTodayRow
        ? {
            id: myTodayRow.id,
            workDate: myTodayRow.workDate,
            checkInTime: myTodayRow.checkInTime,
            checkOutTime: myTodayRow.checkOutTime,
            workedHours: Number(myTodayRow.workedHours),
            status: myTodayRow.status,
            verificationStatus: myTodayRow.verificationStatus,
            verificationReason: myTodayRow.verificationReason,
            checkInDistanceM: myTodayRow.checkInDistanceM,
          }
        : null;
      const myTodayShift = myRosterShift
        ? {
            code: myRosterShift.code,
            name: myRosterShift.name,
            startTime: myRosterShift.startTime,
            endTime: myRosterShift.endTime,
            workLocationId: myTodayRoster?.workLocationId ?? null,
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
        myTodayShift,
        closeBrief: {
          period: activePeriod,
          totalEmployees: scopedEmps.length,
          anomaliesCount: records.filter(
            (r) =>
              r.status === 'MISSING_CHECKOUT' ||
              r.status === 'LATE' ||
              r.verificationStatus === 'FLAGGED_OUT_OF_ZONE',
          ).length,
          flaggedOutOfZoneCount: records.filter(
            (r) => r.verificationStatus === 'FLAGGED_OUT_OF_ZONE',
          ).length,
          pendingApprovalsCount: approvals.filter(
            (a) =>
              a.status === 'PENDING_MANAGER' ||
              a.status === 'PENDING_HR' ||
              a.status === 'PENDING_ADMIN',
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
          legalEntityName: le?.name ?? 'QHRM',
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

  private extractClientIp(headers?: Record<string, string | string[] | undefined>): string | null {
    const xff = headers?.['x-forwarded-for'] ?? headers?.['x-real-ip'];
    if (Array.isArray(xff)) return xff[0]?.split(',')[0]?.trim() ?? null;
    if (typeof xff === 'string') return xff.split(',')[0]?.trim() ?? null;
    return null;
  }

  async checkInOut(
    actor: RequestContextActor,
    body: {
      time?: string;
      workDate?: string;
      mode?: 'IN' | 'OUT';
      latitude?: number | null;
      longitude?: number | null;
      workLocationId?: string | null;
      note?: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const clientIp = this.extractClientIp(headers);
    const out = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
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

      const canBackdateAttendance =
        actor.role === 'TENANT_ADMIN' ||
        actor.role === 'PLATFORM_ADMIN' ||
        actor.role === 'ENTITY_HR_ADMIN' ||
        Boolean(actor.isCompanyOwner);
      const vnTodayIso = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      const workDate = canBackdateAttendance && body.workDate ? this.resolveWorkDate(body.workDate) : vnTodayIso;
      const serverTimeStr = new Date().toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Ho_Chi_Minh',
      });
      const timeStr = canBackdateAttendance && body.time ? body.time : serverTimeStr;

      const targetEntityId = actor.legalEntityId ?? actor.allowedLegalEntityIds[0];
      await this.assertPeriodNotClosed(db, targetEntityId, workDate.slice(0, 7));

      // Prefer employee's Shift Roster assignment for workDate; fallback to entity default shift
      const [roster] = actor.employeeId
        ? await db
            .select()
            .from(shiftRosterAssignments)
            .where(
              and(
                eq(shiftRosterAssignments.employeeId, actor.employeeId),
                eq(shiftRosterAssignments.workDate, workDate),
              ),
            )
            .limit(1)
        : [];

      let activeShift: NightOrRotatingShiftConfig & { id: string | null };
      if (roster) {
        const [rShift] = await db
          .select()
          .from(workShifts)
          .where(eq(workShifts.id, roster.shiftId))
          .limit(1);
        activeShift = rShift
          ? {
              id: rShift.id,
              code: rShift.code,
              startTime: rShift.startTime,
              endTime: rShift.endTime,
              breakMinutes: rShift.breakMinutes,
              graceMinutes: rShift.graceMinutes,
              standardHours: Number(rShift.standardHours),
              isNightShift: rShift.isNightShift,
            }
          : await this.resolveEntityShift(db, targetEntityId);
      } else {
        activeShift = await this.resolveEntityShift(db, targetEntityId);
      }

      // Verify Mobile PWA Geofence & Office IP (strictly NO Selfie per ADR-0006 Q9)
      const entityLocations = await db
        .select()
        .from(workLocations)
        .where(eq(workLocations.legalEntityId, targetEntityId));

      const locationCheck = verifyCheckInLocation(
        entityLocations.map((l) => ({
          id: l.id,
          code: l.code,
          name: l.name,
          latitude: l.latitude !== null ? Number(l.latitude) : null,
          longitude: l.longitude !== null ? Number(l.longitude) : null,
          radiusMeters: l.radiusMeters,
          allowedIps: l.allowedIpsJson,
          requireGps: l.requireGps,
          requireOfficeIp: l.requireOfficeIp,
          allowOutOfZoneFlagged: l.allowOutOfZoneFlagged,
          active: l.active,
        })),
        {
          latitude: body.latitude,
          longitude: body.longitude,
          clientIp,
          preferredLocationId: roster?.workLocationId ?? body.workLocationId ?? null,
        },
      );

      if (!locationCheck.allowed) {
        throw new BadRequestException(locationCheck.reason);
      }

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

      if (existing && body.mode === 'IN' && existing.checkInTime) {
        throw new BadRequestException(
          `Bạn đã chấm công vào lúc ${existing.checkInTime} hôm nay. Vui lòng chọn Chấm công ra (Check-Out) khi kết thúc ca.`,
        );
      }

      const entityManagers =
        locationCheck.verificationStatus === 'FLAGGED_OUT_OF_ZONE'
          ? await db
              .select({ id: employees.id, email: employees.email, role: employees.role })
              .from(employees)
              .where(eq(employees.legalEntityId, targetEntityId))
          : [];

      if (!existing) {
        const evalResult = activeShift.isNightShift
          ? evaluateNightOrRotatingShift({
              shift: activeShift,
              checkInTime: timeStr,
              checkOutTime: null,
            })
          : evaluateDailyAttendance({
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
            workLocationId: locationCheck.matchedLocationId,
            checkInTime: timeStr,
            checkOutTime: null,
            checkInAt: new Date(),
            checkInLat: body.latitude != null ? String(body.latitude) : null,
            checkInLng: body.longitude != null ? String(body.longitude) : null,
            checkInDistanceM: locationCheck.distanceMeters,
            checkInIp: clientIp,
            verificationStatus: locationCheck.verificationStatus,
            verificationReason: locationCheck.reason,
            workedHours: String(evalResult.workedHours),
            lateMinutes: evalResult.lateMinutes,
            earlyLeaveMinutes: evalResult.earlyLeaveMinutes,
            status: evalResult.status,
            note: body.note ?? null,
            updatedBy: actor.email,
          })
          .returning();
        await this.actorResolver.recordAudit(
          db,
          actor,
          'attendance:check_in',
          'attendance_records',
          created.id,
          {
            workDate,
            timeStr,
            shiftCode: activeShift.code,
            verificationStatus: locationCheck.verificationStatus,
            distanceMeters: locationCheck.distanceMeters,
          },
          headers,
        );
        return {
          record: created,
          flagged: locationCheck.verificationStatus === 'FLAGGED_OUT_OF_ZONE',
          reason: locationCheck.reason,
          managers: entityManagers.filter(
            (m) =>
              m.role === 'ENTITY_HR_ADMIN' ||
              m.role === 'LINE_MANAGER' ||
              m.role === 'TENANT_ADMIN',
          ),
        };
      }

      const evalResult = evaluateNightOrRotatingShift({
        shift: activeShift,
        checkInTime: existing.checkInTime ?? timeStr,
        checkOutTime: body.mode === 'OUT' || existing.checkInTime ? timeStr : null,
      });
      const dateType = classifyWorkDateType(workDate);
      const otExtra = Math.max(0, evalResult.workedHours - activeShift.standardHours);
      const nextVerificationStatus =
        existing.verificationStatus === 'FLAGGED_OUT_OF_ZONE'
          ? 'FLAGGED_OUT_OF_ZONE'
          : locationCheck.verificationStatus;

      const [updated] = await db
        .update(attendanceRecords)
        .set({
          checkOutTime: body.mode === 'OUT' || existing.checkInTime ? timeStr : existing.checkOutTime,
          checkOutAt: new Date(),
          checkOutLat: body.latitude != null ? String(body.latitude) : existing.checkOutLat,
          checkOutLng: body.longitude != null ? String(body.longitude) : existing.checkOutLng,
          checkOutDistanceM: locationCheck.distanceMeters ?? existing.checkOutDistanceM,
          checkOutIp: clientIp ?? existing.checkOutIp,
          verificationStatus: nextVerificationStatus,
          verificationReason:
            locationCheck.verificationStatus === 'FLAGGED_OUT_OF_ZONE'
              ? locationCheck.reason
              : existing.verificationReason,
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
        {
          workDate,
          timeStr,
          workedHours: evalResult.workedHours,
          nightHours: evalResult.nightHours,
          verificationStatus: nextVerificationStatus,
        },
        headers,
      );
      return {
        record: updated,
        flagged: locationCheck.verificationStatus === 'FLAGGED_OUT_OF_ZONE',
        reason: locationCheck.reason,
        managers: entityManagers.filter(
          (m) =>
            m.role === 'ENTITY_HR_ADMIN' ||
            m.role === 'LINE_MANAGER' ||
            m.role === 'TENANT_ADMIN',
        ),
      };
    });

    if (out.flagged && out.managers.length > 0) {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        out.managers.map((m) => ({ employeeId: m.id, email: m.email })),
        {
          category: 'ATTENDANCE',
          title: `Chấm công ngoài vùng cần duyệt — ${actor.displayName}`,
          body: `${actor.displayName} chấm công ngày ${out.record.workDate}: ${out.reason}`,
          actionUrl: '/attendance',
          resourceType: 'attendance_records',
          resourceId: out.record.id,
          sendEmail: false,
          broadcastWebhooks: true,
        },
      );
    }

    return out.record;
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
    const createdBundle = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      // Lock employee's leave_balances FOR UPDATE to prevent concurrent annual leave double-spend
      await client.query(`SELECT id FROM leave_balances WHERE employee_id = $1 FOR UPDATE`, [actor.employeeId!]);
      const targetEntityId = actor.legalEntityId ?? actor.allowedLegalEntityIds[0];
      const [balances, rules, allEmps] = await Promise.all([
        db
          .select()
          .from(leaveBalances)
          .where(eq(leaveBalances.employeeId, actor.employeeId!))
          .orderBy(desc(leaveBalances.year)),
        db.select().from(approvalWorkflowRules),
        db.select().from(employees),
      ]);
      const bal = balances.find((b) => b.year === requestYear) ?? balances[0];

      const available = bal
        ? Number(bal.entitledDays) +
          Number(bal.seniorityDays) +
          Number(bal.carriedOverDays) -
          Number(bal.usedDays) -
          Number(bal.pendingDays)
        : 12;

      const workflow = evaluateApprovalWorkflow(
        rules.map((r) => ({
          id: r.id,
          legalEntityId: r.legalEntityId,
          requestType: r.requestType as ApprovalRequestType,
          name: r.name,
          priority: r.priority,
          minDaysOrHours: r.minDaysOrHours !== null ? Number(r.minDaysOrHours) : null,
          maxDaysOrHours: r.maxDaysOrHours !== null ? Number(r.maxDaysOrHours) : null,
          leaveCategory: (r.leaveCategory as LeaveCategory | null) ?? null,
          steps: normalizeWorkflowSteps(r.stepsJson),
          active: r.active,
        })),
        {
          legalEntityId: targetEntityId,
          requestType: body.requestType,
          leaveCategory: body.leaveCategory,
          daysOrHours: Number(body.daysOrHours),
          availableAnnualLeaveDays: available,
        },
      );

      if (!workflow.valid) {
        throw new BadRequestException(workflow.reason);
      }

      const [req] = await db
        .insert(approvalRequests)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: targetEntityId,
          employeeId: actor.employeeId!,
          requestType: body.requestType,
          leaveCategory: body.leaveCategory ?? null,
          startDate: body.startDate,
          endDate: body.endDate,
          daysOrHours: String(Number(body.daysOrHours)),
          reason: body.reason,
          status: workflow.initialStatus,
          stepsJson: workflow.steps,
          currentStepIndex: 0,
          workflowRuleId: workflow.matchedRuleId,
          decisionHistoryJson: [],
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
        {
          requestType: body.requestType,
          daysOrHours: body.daysOrHours,
          workflowRuleName: workflow.matchedRuleName,
          stepCount: workflow.steps.length,
        },
        headers,
      );

      const firstStep = workflow.steps[0];
      const approvers = allEmps.filter((e) => {
        if (e.status !== 'ACTIVE' || e.id === actor.employeeId) return false;
        if (firstStep.approverType === 'SPECIFIC_EMPLOYEE') {
          return e.id === firstStep.approverEmployeeId;
        }
        if (firstStep.approverType === 'TENANT_ADMIN') return e.role === 'TENANT_ADMIN';
        if (firstStep.approverType === 'PAYROLL_ADMIN') {
          return e.role === 'PAYROLL_ADMIN' && e.legalEntityId === targetEntityId;
        }
        if (firstStep.approverType === 'ENTITY_HR_ADMIN') {
          return e.role === 'ENTITY_HR_ADMIN' && e.legalEntityId === targetEntityId;
        }
        return (
          (e.role === 'LINE_MANAGER' && e.departmentId === actor.departmentId) ||
          (e.role === 'ENTITY_HR_ADMIN' && e.legalEntityId === targetEntityId)
        );
      });

      return { req, approvers };
    });

    if (createdBundle.approvers.length > 0) {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        createdBundle.approvers.map((a) => ({ employeeId: a.id, email: a.email })),
        {
          category: 'APPROVAL',
          title: `Đơn cần duyệt từ ${actor.displayName} (${body.requestType})`,
          body: `${actor.displayName} gửi đơn ${body.requestType} (${body.daysOrHours} ngày/giờ, ${body.startDate} → ${body.endDate}): ${body.reason}`,
          actionUrl: '/attendance',
          resourceType: 'approval_requests',
          resourceId: createdBundle.req.id,
          sendEmail: true,
          broadcastWebhooks: true,
        },
      );
    }

    return createdBundle.req;
  }

  /**
   * Hardened dynamic N-step approval decision engine:
   * - Rejects re-deciding finalized requests (APPROVED / REJECTED / CANCELLED)
   * - Evaluates step-level authorization across LINE_MANAGER (+ delegations), ENTITY_HR_ADMIN,
   *   PAYROLL_ADMIN, TENANT_ADMIN, and SPECIFIC_EMPLOYEE
   * - Records immutable per-step decision history and notifies next approver or requester
   */
  async decideApprovalRequest(
    actor: RequestContextActor,
    requestId: string,
    body: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const decidedBundle = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      // Lock approval request row FOR UPDATE to prevent concurrent double-approval / double-deduction
      await client.query(`SELECT id FROM approval_requests WHERE id = $1 FOR UPDATE`, [requestId]);
      const [req] = await db
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
        .limit(1);
      if (!req) {
        throw new BadRequestException('Không tìm thấy đơn yêu cầu.');
      }

      if (actor.employeeId && req.employeeId === actor.employeeId && !actor.isCompanyOwner) {
        throw new ForbiddenException('Không thể tự phê duyệt đơn nghỉ phép / tăng ca / giải trình của chính mình.');
      }

      if (
        req.status !== 'PENDING_MANAGER' &&
        req.status !== 'PENDING_HR' &&
        req.status !== 'PENDING_ADMIN'
      ) {
        throw new BadRequestException(
          `Đơn đã được xử lý xong (${req.status}), không thể duyệt/từ chối lại.`,
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, req.employeeId))
        .limit(1);

      const steps = normalizeWorkflowSteps(req.stepsJson);
      const existingHistory = (req.decisionHistoryJson ?? []) as unknown as ApprovalDecisionEntry[];
      const transition = advanceApprovalWorkflow({
        steps,
        currentStepIndex: req.currentStepIndex,
        existingHistory,
        decision: body.decision,
        comment: body.rejectionReason,
        actor,
        targetLegalEntityId: req.legalEntityId,
        targetDepartmentId: emp?.departmentId ?? null,
      });

      if (!transition.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN_SCOPE',
          message: transition.reason,
          action: 'leave:approve',
          routeTo: 'COMPANY_OWNER',
        });
      }

      const reqYear = Number(req.startDate.slice(0, 4));
      const balances = await db
        .select()
        .from(leaveBalances)
        .where(eq(leaveBalances.employeeId, req.employeeId))
        .orderBy(desc(leaveBalances.year));
      const bal = balances.find((b) => b.year === reqYear) ?? balances[0];
      const daysOrHours = Number(req.daysOrHours);

      if (transition.nextStatus === 'REJECTED') {
        const [rejected] = await db
          .update(approvalRequests)
          .set({
            status: 'REJECTED',
            decisionHistoryJson: transition.history as unknown as Array<Record<string, unknown>>,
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
          { reason: body.rejectionReason, stepIndex: req.currentStepIndex },
          headers,
        );
        return { updated: rejected, emp, nextApprovers: [] as Array<{ id: string; email: string }>, finalOutcome: 'REJECTED' as const };
      }

      if (transition.nextStep) {
        const [escalated] = await db
          .update(approvalRequests)
          .set({
            managerDecidedBy: req.currentStepIndex === 0 ? actor.email : req.managerDecidedBy,
            hrDecidedBy: req.status === 'PENDING_HR' ? actor.email : req.hrDecidedBy,
            currentStepIndex: transition.nextStepIndex,
            status: transition.nextStatus,
            decisionHistoryJson: transition.history as unknown as Array<Record<string, unknown>>,
          })
          .where(eq(approvalRequests.id, req.id))
          .returning();

        await this.actorResolver.recordAudit(
          db,
          actor,
          'approval_request:step_approve',
          'approval_requests',
          req.id,
          { nextStepIndex: transition.nextStepIndex, nextStatus: transition.nextStatus },
          headers,
        );

        const allEmps = await db.select().from(employees);
        const nextStep = transition.nextStep;
        const nextApprovers = allEmps
          .filter((e) => {
            if (e.status !== 'ACTIVE' || e.id === req.employeeId) return false;
            if (nextStep.approverType === 'SPECIFIC_EMPLOYEE') return e.id === nextStep.approverEmployeeId;
            if (nextStep.approverType === 'TENANT_ADMIN') return e.role === 'TENANT_ADMIN';
            if (nextStep.approverType === 'PAYROLL_ADMIN') {
              return e.role === 'PAYROLL_ADMIN' && e.legalEntityId === req.legalEntityId;
            }
            if (nextStep.approverType === 'ENTITY_HR_ADMIN') {
              return e.role === 'ENTITY_HR_ADMIN' && e.legalEntityId === req.legalEntityId;
            }
            return e.role === 'LINE_MANAGER' && e.departmentId === emp?.departmentId;
          })
          .map((e) => ({ id: e.id, email: e.email }));

        return { updated: escalated, emp, nextApprovers, finalOutcome: 'ESCALATED' as const };
      }

      const [approved] = await db
        .update(approvalRequests)
        .set({
          status: 'APPROVED',
          managerDecidedBy: req.status === 'PENDING_MANAGER' ? actor.email : req.managerDecidedBy,
          hrDecidedBy: req.status === 'PENDING_HR' ? actor.email : req.hrDecidedBy,
          decisionHistoryJson: transition.history as unknown as Array<Record<string, unknown>>,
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
            .set({ status: 'RESOLVED' })
            .where(eq(attendanceConfirmations.id, conf.id));
        }
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'approval_request:approve',
        'approval_requests',
        req.id,
        { requestType: req.requestType, daysOrHours },
        headers,
      );
      return { updated: approved, emp, nextApprovers: [] as Array<{ id: string; email: string }>, finalOutcome: 'APPROVED' as const };
    });

    if (decidedBundle.finalOutcome === 'ESCALATED' && decidedBundle.nextApprovers.length > 0) {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        decidedBundle.nextApprovers.map((a) => ({ employeeId: a.id, email: a.email })),
        {
          category: 'APPROVAL',
          title: `Đơn chuyển cấp duyệt tiếp theo (${decidedBundle.updated.requestType})`,
          body: `${actor.displayName} đã duyệt bước trước cho đơn của ${decidedBundle.emp ? `${decidedBundle.emp.lastName} ${decidedBundle.emp.firstName}` : 'nhân viên'}. Vui lòng vào QHRM duyệt bước tiếp theo.`,
          actionUrl: '/attendance',
          resourceType: 'approval_requests',
          resourceId: decidedBundle.updated.id,
          sendEmail: true,
          broadcastWebhooks: true,
        },
      );
    } else if (decidedBundle.emp) {
      const approved = decidedBundle.finalOutcome === 'APPROVED';
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        [{ employeeId: decidedBundle.emp.id, email: decidedBundle.emp.email }],
        {
          category: 'APPROVAL',
          title: approved
            ? `Đơn ${decidedBundle.updated.requestType} đã được phê duyệt`
            : `Đơn ${decidedBundle.updated.requestType} đã bị từ chối`,
          body: approved
            ? `${actor.displayName} đã phê duyệt đơn ngày ${decidedBundle.updated.startDate} → ${decidedBundle.updated.endDate}.`
            : `${actor.displayName} đã từ chối đơn ngày ${decidedBundle.updated.startDate}: ${decidedBundle.updated.rejectionReason ?? ''}`,
          actionUrl: '/ess',
          resourceType: 'approval_requests',
          resourceId: decidedBundle.updated.id,
          sendEmail: true,
        },
      );
    }

    return decidedBundle.updated;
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
          .filter(
            (r) =>
              r.employeeId === emp.id &&
              r.workDate.startsWith(body.period) &&
              // Exclude unapproved out-of-zone mobile punches until Manager/HR approves exception
              r.verificationStatus !== 'FLAGGED_OUT_OF_ZONE',
          )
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
          (a.status === 'PENDING_MANAGER' || a.status === 'PENDING_HR' || a.status === 'PENDING_ADMIN'),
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
