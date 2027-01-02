import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import type {
  ApprovalRequestType,
  ApprovalWorkflowStep,
  LeaveCategory,
  RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import {
  approvalRequests,
  approvalWorkflowRules,
  attendanceRecords,
  employees,
  legalEntities,
  shiftRosterAssignments,
  workLocations,
  workShifts,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { authorizeAction, getRoleScope } from '../../iam/domain/rbac-policy';
import { NotificationHubService } from '../../../infrastructure/notifications/notification-hub.service';
import { classifyWorkDateType } from '../domain/vn-holidays-and-shifts';
import { detectMissingAttendanceExceptions } from '../domain/missing-checkin-detector';
import { getVnTodayIso } from '../../../shared/vn-date';

@Injectable()
export class Wave1OperationsUseCases {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(NotificationHubService) private readonly notificationHub: NotificationHubService,
  ) {}

  private assertCanConfigureOps(
    actor: RequestContextActor,
    action: string,
    targetLegalEntityId?: string | null,
  ) {
    if (
      actor.role !== 'TENANT_ADMIN' &&
      actor.role !== 'PLATFORM_ADMIN' &&
      actor.role !== 'ENTITY_HR_ADMIN' &&
      !actor.isCompanyOwner
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Chỉ Chủ doanh nghiệp hoặc Quản trị nhân sự mới có quyền cấu hình mục này.',
        action,
        routeTo: 'COMPANY_OWNER',
      });
    }
    if (
      targetLegalEntityId &&
      actor.role === 'ENTITY_HR_ADMIN' &&
      !actor.isCompanyOwner &&
      !actor.allowedLegalEntityIds.includes(targetLegalEntityId)
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Bạn không có quyền cấu hình vận hành cho Pháp nhân khác.',
        action,
        routeTo: 'COMPANY_OWNER',
      });
    }
  }

  // ============================================================================
  // 1. Dynamic Multi-Level Approval Workflow Rules CRUD
  // ============================================================================

  async listWorkflowRules(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rules, entities] = await Promise.all([
        db
          .select()
          .from(approvalWorkflowRules)
          .orderBy(desc(approvalWorkflowRules.priority), asc(approvalWorkflowRules.name)),
        db.select().from(legalEntities),
      ]);
      const leMap = new Map(entities.map((e) => [e.id, e.name]));

      return rules.map((r) => ({
        id: r.id,
        legalEntityId: r.legalEntityId,
        legalEntityName: r.legalEntityId ? (leMap.get(r.legalEntityId) ?? 'Pháp nhân') : 'Toàn doanh nghiệp',
        requestType: r.requestType,
        name: r.name,
        priority: r.priority,
        minDaysOrHours: r.minDaysOrHours !== null ? Number(r.minDaysOrHours) : null,
        maxDaysOrHours: r.maxDaysOrHours !== null ? Number(r.maxDaysOrHours) : null,
        leaveCategory: r.leaveCategory,
        steps: r.stepsJson,
        active: r.active,
        createdBy: r.createdBy,
        updatedAt: r.updatedAt.toISOString(),
      }));
    });
  }

  async createWorkflowRule(
    actor: RequestContextActor,
    body: {
      legalEntityId?: string | null;
      requestType: ApprovalRequestType;
      name: string;
      priority: number;
      minDaysOrHours?: number | null;
      maxDaysOrHours?: number | null;
      leaveCategory?: LeaveCategory | null;
      steps: ApprovalWorkflowStep[];
      active: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanConfigureOps(actor, 'workflow_rule:write');
    if (
      body.minDaysOrHours !== null &&
      body.minDaysOrHours !== undefined &&
      body.maxDaysOrHours !== null &&
      body.maxDaysOrHours !== undefined &&
      body.maxDaysOrHours < body.minDaysOrHours
    ) {
      throw new BadRequestException('Giá trị tối đa không được nhỏ hơn giá trị tối thiểu.');
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [created] = await db
        .insert(approvalWorkflowRules)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId ?? null,
          requestType: body.requestType,
          name: body.name,
          priority: body.priority,
          minDaysOrHours:
            body.minDaysOrHours !== null && body.minDaysOrHours !== undefined
              ? String(body.minDaysOrHours)
              : null,
          maxDaysOrHours:
            body.maxDaysOrHours !== null && body.maxDaysOrHours !== undefined
              ? String(body.maxDaysOrHours)
              : null,
          leaveCategory: body.leaveCategory ?? null,
          stepsJson: body.steps,
          active: body.active,
          createdBy: actor.email,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'workflow_rule:create',
        'approval_workflow_rules',
        created.id,
        { name: created.name, requestType: created.requestType, stepCount: body.steps.length },
        headers,
      );
      return created;
    });
  }

  async updateWorkflowRule(
    actor: RequestContextActor,
    ruleId: string,
    body: Partial<{
      legalEntityId: string | null;
      requestType: ApprovalRequestType;
      name: string;
      priority: number;
      minDaysOrHours: number | null;
      maxDaysOrHours: number | null;
      leaveCategory: LeaveCategory | null;
      steps: ApprovalWorkflowStep[];
      active: boolean;
    }>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanConfigureOps(actor, 'workflow_rule:write');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(approvalWorkflowRules)
        .where(eq(approvalWorkflowRules.id, ruleId))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy quy tắc phê duyệt.');

      const [updated] = await db
        .update(approvalWorkflowRules)
        .set({
          legalEntityId:
            body.legalEntityId !== undefined ? body.legalEntityId : existing.legalEntityId,
          requestType: body.requestType ?? existing.requestType,
          name: body.name ?? existing.name,
          priority: body.priority ?? existing.priority,
          minDaysOrHours:
            body.minDaysOrHours !== undefined
              ? body.minDaysOrHours === null
                ? null
                : String(body.minDaysOrHours)
              : existing.minDaysOrHours,
          maxDaysOrHours:
            body.maxDaysOrHours !== undefined
              ? body.maxDaysOrHours === null
                ? null
                : String(body.maxDaysOrHours)
              : existing.maxDaysOrHours,
          leaveCategory:
            body.leaveCategory !== undefined ? body.leaveCategory : existing.leaveCategory,
          stepsJson: body.steps ?? existing.stepsJson,
          active: body.active !== undefined ? body.active : existing.active,
          updatedAt: new Date(),
        })
        .where(eq(approvalWorkflowRules.id, ruleId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'workflow_rule:update',
        'approval_workflow_rules',
        ruleId,
        { name: updated.name, active: updated.active },
        headers,
      );
      return updated;
    });
  }

  async deleteWorkflowRule(
    actor: RequestContextActor,
    ruleId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanConfigureOps(actor, 'workflow_rule:delete');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await db.delete(approvalWorkflowRules).where(eq(approvalWorkflowRules.id, ruleId));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'workflow_rule:delete',
        'approval_workflow_rules',
        ruleId,
        {},
        headers,
      );
      return { deleted: true, id: ruleId };
    });
  }

  // ============================================================================
  // 2. Work Locations CRUD (GPS Geofencing + Office IP — NO Selfie)
  // ============================================================================

  async listWorkLocations(actor: RequestContextActor, legalEntityId?: string) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rows, entities] = await Promise.all([
        db.select().from(workLocations).orderBy(asc(workLocations.name)),
        db.select().from(legalEntities),
      ]);
      const leMap = new Map(entities.map((e) => [e.id, e.name]));

      return rows
        .filter((r) => !legalEntityId || r.legalEntityId === legalEntityId)
        .map((r) => ({
          id: r.id,
          legalEntityId: r.legalEntityId,
          legalEntityName: leMap.get(r.legalEntityId) ?? '',
          code: r.code,
          name: r.name,
          address: r.address,
          latitude: r.latitude !== null ? Number(r.latitude) : null,
          longitude: r.longitude !== null ? Number(r.longitude) : null,
          radiusMeters: r.radiusMeters,
          allowedIps: r.allowedIpsJson,
          requireGps: r.requireGps,
          requireOfficeIp: r.requireOfficeIp,
          allowOutOfZoneFlagged: r.allowOutOfZoneFlagged,
          active: r.active,
        }));
    });
  }

  async createWorkLocation(
    actor: RequestContextActor,
    body: {
      legalEntityId: string;
      code: string;
      name: string;
      address?: string;
      latitude?: number | null;
      longitude?: number | null;
      radiusMeters: number;
      allowedIps: string[];
      requireGps: boolean;
      requireOfficeIp: boolean;
      allowOutOfZoneFlagged: boolean;
      active: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanConfigureOps(actor, 'work_location:write');
    if (body.requireGps && (body.latitude == null || body.longitude == null)) {
      throw new BadRequestException('Khi bật xác thực GPS, vui lòng nhập vĩ độ & kinh độ địa điểm.');
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [created] = await db
        .insert(workLocations)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          code: body.code.toUpperCase(),
          name: body.name,
          address: body.address ?? null,
          latitude: body.latitude != null ? String(body.latitude) : null,
          longitude: body.longitude != null ? String(body.longitude) : null,
          radiusMeters: body.radiusMeters,
          allowedIpsJson: body.allowedIps,
          requireGps: body.requireGps,
          requireOfficeIp: body.requireOfficeIp,
          allowOutOfZoneFlagged: body.allowOutOfZoneFlagged,
          active: body.active,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'work_location:create',
        'work_locations',
        created.id,
        { code: created.code, name: created.name, radiusMeters: created.radiusMeters },
        headers,
      );
      return created;
    });
  }

  async updateWorkLocation(
    actor: RequestContextActor,
    locationId: string,
    body: Partial<{
      code: string;
      name: string;
      address: string;
      latitude: number | null;
      longitude: number | null;
      radiusMeters: number;
      allowedIps: string[];
      requireGps: boolean;
      requireOfficeIp: boolean;
      allowOutOfZoneFlagged: boolean;
      active: boolean;
    }>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanConfigureOps(actor, 'work_location:write');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(workLocations)
        .where(eq(workLocations.id, locationId))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy địa điểm chấm công.');

      const [updated] = await db
        .update(workLocations)
        .set({
          code: body.code ? body.code.toUpperCase() : existing.code,
          name: body.name ?? existing.name,
          address: body.address !== undefined ? body.address : existing.address,
          latitude:
            body.latitude !== undefined
              ? body.latitude === null
                ? null
                : String(body.latitude)
              : existing.latitude,
          longitude:
            body.longitude !== undefined
              ? body.longitude === null
                ? null
                : String(body.longitude)
              : existing.longitude,
          radiusMeters: body.radiusMeters ?? existing.radiusMeters,
          allowedIpsJson: body.allowedIps ?? existing.allowedIpsJson,
          requireGps: body.requireGps !== undefined ? body.requireGps : existing.requireGps,
          requireOfficeIp:
            body.requireOfficeIp !== undefined ? body.requireOfficeIp : existing.requireOfficeIp,
          allowOutOfZoneFlagged:
            body.allowOutOfZoneFlagged !== undefined
              ? body.allowOutOfZoneFlagged
              : existing.allowOutOfZoneFlagged,
          active: body.active !== undefined ? body.active : existing.active,
          updatedAt: new Date(),
        })
        .where(eq(workLocations.id, locationId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'work_location:update',
        'work_locations',
        locationId,
        { code: updated.code, active: updated.active },
        headers,
      );
      return updated;
    });
  }

  async deleteWorkLocation(
    actor: RequestContextActor,
    locationId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanConfigureOps(actor, 'work_location:delete');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await db.delete(workLocations).where(eq(workLocations.id, locationId));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'work_location:delete',
        'work_locations',
        locationId,
        {},
        headers,
      );
      return { deleted: true, id: locationId };
    });
  }

  // ============================================================================
  // 3. Shift Roster Matrix (Employee × Date → Shift & Work Location)
  // ============================================================================

  async getShiftRoster(actor: RequestContextActor, fromDate?: string, toDate?: string) {
    const today = new Date();
    const mondayOffset = (today.getDay() + 6) % 7;
    const defaultStart = new Date(today);
    defaultStart.setDate(today.getDate() - mondayOffset);
    const defaultEnd = new Date(defaultStart);
    defaultEnd.setDate(defaultStart.getDate() + 6);

    const from =
      fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)
        ? fromDate
        : defaultStart.toISOString().slice(0, 10);
    const to =
      toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : defaultEnd.toISOString().slice(0, 10);

    const scope = getRoleScope(actor.role);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allShifts, allLocations, rosterRows] = await Promise.all([
        db.select().from(employees).orderBy(asc(employees.employeeCode)),
        db.select().from(workShifts).orderBy(asc(workShifts.code)),
        db.select().from(workLocations).orderBy(asc(workLocations.name)),
        db
          .select()
          .from(shiftRosterAssignments)
          .where(
            and(
              gte(shiftRosterAssignments.workDate, from),
              lte(shiftRosterAssignments.workDate, to),
            ),
          ),
      ]);

      const scopedEmps = allEmps.filter((e) => {
        if (e.status !== 'ACTIVE') return false;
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

      const empIds = new Set(scopedEmps.map((e) => e.id));
      const shiftMap = new Map(allShifts.map((s) => [s.id, s]));
      const locMap = new Map(allLocations.map((l) => [l.id, l]));

      return {
        from,
        to,
        employees: scopedEmps.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: `${e.lastName} ${e.firstName}`,
          jobTitle: e.jobTitle,
          legalEntityId: e.legalEntityId,
          departmentId: e.departmentId,
        })),
        shifts: allShifts.map((s) => ({
          id: s.id,
          legalEntityId: s.legalEntityId,
          code: s.code,
          name: s.name,
          startTime: s.startTime,
          endTime: s.endTime,
          isNightShift: s.isNightShift,
        })),
        locations: allLocations.map((l) => ({
          id: l.id,
          legalEntityId: l.legalEntityId,
          code: l.code,
          name: l.name,
        })),
        assignments: rosterRows
          .filter((r) => empIds.has(r.employeeId))
          .map((r) => {
            const sh = shiftMap.get(r.shiftId);
            const loc = r.workLocationId ? locMap.get(r.workLocationId) : null;
            return {
              id: r.id,
              employeeId: r.employeeId,
              workDate: r.workDate,
              shiftId: r.shiftId,
              shiftCode: sh?.code ?? '',
              shiftName: sh?.name ?? '',
              startTime: sh?.startTime ?? '',
              endTime: sh?.endTime ?? '',
              isNightShift: sh?.isNightShift ?? false,
              workLocationId: r.workLocationId,
              workLocationName: loc?.name ?? null,
              note: r.note,
            };
          }),
      };
    });
  }

  async bulkAssignShiftRoster(
    actor: RequestContextActor,
    body: {
      legalEntityId: string;
      employeeIds: string[];
      dates: string[];
      shiftId: string;
      workLocationId?: string | null;
      note?: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'attendance:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      let upserted = 0;
      for (const employeeId of body.employeeIds) {
        for (const workDate of body.dates) {
          const [existing] = await db
            .select({ id: shiftRosterAssignments.id })
            .from(shiftRosterAssignments)
            .where(
              and(
                eq(shiftRosterAssignments.employeeId, employeeId),
                eq(shiftRosterAssignments.workDate, workDate),
              ),
            )
            .limit(1);

          if (existing) {
            await db
              .update(shiftRosterAssignments)
              .set({
                shiftId: body.shiftId,
                workLocationId: body.workLocationId ?? null,
                note: body.note ?? null,
                assignedBy: actor.email,
                updatedAt: new Date(),
              })
              .where(eq(shiftRosterAssignments.id, existing.id));
          } else {
            await db.insert(shiftRosterAssignments).values({
              enterpriseId: actor.enterpriseId,
              legalEntityId: body.legalEntityId,
              employeeId,
              shiftId: body.shiftId,
              workLocationId: body.workLocationId ?? null,
              workDate,
              note: body.note ?? null,
              assignedBy: actor.email,
            });
          }
          upserted += 1;
        }
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'shift_roster:bulk_assign',
        'shift_roster_assignments',
        null,
        {
          employeeCount: body.employeeIds.length,
          dateCount: body.dates.length,
          shiftId: body.shiftId,
          upserted,
        },
        headers,
      );
      return { upserted };
    });
  }

  async deleteRosterAssignment(
    actor: RequestContextActor,
    assignmentId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const auth = authorizeAction(actor, 'attendance:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId ?? actor.allowedLegalEntityIds[0],
    });
    if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await db.delete(shiftRosterAssignments).where(eq(shiftRosterAssignments.id, assignmentId));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'shift_roster:delete',
        'shift_roster_assignments',
        assignmentId,
        {},
        headers,
      );
      return { deleted: true, id: assignmentId };
    });
  }

  // ============================================================================
  // 4. Approve Flagged Out-of-Zone Check-in + Missing Attendance Exceptions & Reminders
  // ============================================================================

  async approveFlaggedCheckIn(
    actor: RequestContextActor,
    recordId: string,
    note?: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const result = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rec] = await db
        .select()
        .from(attendanceRecords)
        .where(eq(attendanceRecords.id, recordId))
        .limit(1);
      if (!rec) throw new BadRequestException('Không tìm thấy bản ghi chấm công.');

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, rec.employeeId))
        .limit(1);

      const auth = authorizeAction(actor, 'leave:approve', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: rec.legalEntityId,
        departmentId: emp?.departmentId ?? null,
      });
      if (!auth.allowed) throw new ForbiddenException(auth.guidedError);

      const [updated] = await db
        .update(attendanceRecords)
        .set({
          verificationStatus: 'APPROVED_EXCEPTION',
          flaggedApprovedBy: actor.email,
          note: note?.trim() ? `[Duyệt ngoại lệ] ${note.trim()}` : rec.note,
          updatedBy: actor.email,
        })
        .where(eq(attendanceRecords.id, recordId))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance:approve_flagged_exception',
        'attendance_records',
        recordId,
        { workDate: rec.workDate, note },
        headers,
      );
      return { updated, emp };
    });

    if (result.emp) {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        [{ employeeId: result.emp.id, email: result.emp.email }],
        {
          category: 'ATTENDANCE',
          title: `Đã duyệt ngoại lệ chấm công ngày ${result.updated.workDate}`,
          body: `${actor.displayName} đã xác nhận hợp lệ lượt chấm công ngoài vùng ngày ${result.updated.workDate}.`,
          actionUrl: '/ess',
          resourceType: 'attendance_records',
          resourceId: result.updated.id,
          sendEmail: false,
        },
      );
    }

    return result.updated;
  }

  async getDailyExceptions(actor: RequestContextActor, workDateParam?: string) {
    const workDate =
      workDateParam && /^\d{4}-\d{2}-\d{2}$/.test(workDateParam)
        ? workDateParam
        : getVnTodayIso();
    const scope = getRoleScope(actor.role);
    const dateType = classifyWorkDateType(workDate);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, dayRecords, dayRoster, approvedLeaves] = await Promise.all([
        db.select().from(employees),
        db.select().from(attendanceRecords).where(eq(attendanceRecords.workDate, workDate)),
        db.select().from(shiftRosterAssignments).where(eq(shiftRosterAssignments.workDate, workDate)),
        db
          .select()
          .from(approvalRequests)
          .where(
            and(
              eq(approvalRequests.requestType, 'LEAVE'),
              eq(approvalRequests.status, 'APPROVED'),
              lte(approvalRequests.startDate, workDate),
              gte(approvalRequests.endDate, workDate),
            ),
          ),
      ]);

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

      const exceptions = detectMissingAttendanceExceptions({
        workDate,
        isHolidayOrWeekend: dateType !== 'WEEKDAY',
        employees: scopedEmps.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: `${e.lastName} ${e.firstName}`,
          email: e.email,
          status: e.status,
        })),
        rosteredEmployeeIds: new Set(dayRoster.map((r) => r.employeeId)),
        approvedLeaveEmployeeIds: new Set(approvedLeaves.map((l) => l.employeeId)),
        attendanceByEmployeeId: new Map(
          dayRecords.map((r) => [
            r.employeeId,
            {
              checkInTime: r.checkInTime,
              checkOutTime: r.checkOutTime,
              lateMinutes: r.lateMinutes,
              verificationStatus: r.verificationStatus,
              verificationReason: r.verificationReason,
            },
          ]),
        ),
        checkCheckoutMissing: true,
      });

      return { workDate, count: exceptions.length, exceptions };
    });
  }

  async sendAttendanceReminders(
    actor: RequestContextActor,
    workDateParam?: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanConfigureOps(actor, 'attendance:send_reminders');
    const summary = await this.getDailyExceptions(actor, workDateParam);
    const actionable = summary.exceptions.filter(
      (e) => e.exceptionType === 'MISSING_CHECK_IN' || e.exceptionType === 'MISSING_CHECK_OUT',
    );

    for (const item of actionable) {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        [{ employeeId: item.employeeId, email: item.employeeEmail }],
        {
          category: 'ATTENDANCE',
          title:
            item.exceptionType === 'MISSING_CHECK_IN'
              ? `Nhắc chấm công ngày ${item.workDate}`
              : `Nhắc chấm công ra ngày ${item.workDate}`,
          body: `${item.detail} Vui lòng kiểm tra trên Cổng cá nhân (ESS) hoặc gửi đơn giải trình công.`,
          actionUrl: '/ess',
          resourceType: 'attendance_reminder',
          resourceId: `${item.workDate}:${item.employeeId}`,
          sendEmail: true,
        },
      );
    }

    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'attendance:send_reminders',
        'attendance_records',
        null,
        { workDate: summary.workDate, remindedCount: actionable.length },
        headers,
      );
    });

    return { workDate: summary.workDate, remindedCount: actionable.length };
  }
}
