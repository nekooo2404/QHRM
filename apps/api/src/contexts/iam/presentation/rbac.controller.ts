import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { systemRoleSchema, type RequestContextActor } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import {
  approvalDelegations,
  departments,
  employeeRoleAssignments,
  employees,
  enterprises,
  legalEntities,
  rbacRoles,
} from '../../../infrastructure/db/schema';
import { CurrentActor } from '../infrastructure/oidc-jwt-auth.guard';
import { ActorResolverService } from '../infrastructure/actor-resolver.service';
import { BUILT_IN_ROLE_TEMPLATES, authorizeAction } from '../domain/rbac-policy';
import { validateWithZod } from '../../../shared/zod-validation.pipe';

const createRoleSchema = z.object({
  code: z.string().trim().min(2).max(64).regex(/^[A-Z0-9_]+$/i),
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(400).optional(),
  baseRole: systemRoleSchema.default('EMPLOYEE'),
  permissions: z.array(z.string().min(2)).min(1),
});

const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  description: z.string().trim().max(400).optional(),
  permissions: z.array(z.string().min(2)).min(1).optional(),
});

const assignRoleSchema = z.object({
  employeeId: z.string().uuid(),
  roleId: z.string().uuid(),
  scopeType: z.enum(['ENTERPRISE', 'LEGAL_ENTITIES', 'DEPARTMENT_SUBTREE', 'SELF']),
  legalEntityIds: z.array(z.string().uuid()).default([]),
  departmentId: z.string().uuid().nullable().optional(),
});

const createDelegationSchema = z.object({
  delegatorEmployeeId: z.string().uuid().optional(),
  delegateEmployeeId: z.string().uuid(),
  departmentId: z.string().uuid().nullable().optional(),
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(3).max(400),
});

const enterprisePolicySchema = z.object({
  payrollFourEyesEnabled: z.boolean(),
});

@Controller('api/v1/iam')
export class RbacController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
  ) {}

  private assertCanManageAccess(actor: RequestContextActor): void {
    const auth = authorizeAction(actor, 'entity:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }
  }

  /**
   * Ensures the 5 built-in Vietnamese role templates exist for this Enterprise.
   */
  private async ensureSystemRoleTemplates(enterpriseId: string): Promise<void> {
    await this.dbService.withTenantTx(enterpriseId, async (db) => {
      const existing = await db.select({ code: rbacRoles.code }).from(rbacRoles);
      const existingCodes = new Set(existing.map((r) => r.code));
      for (const tpl of BUILT_IN_ROLE_TEMPLATES) {
        if (!existingCodes.has(tpl.code)) {
          await db.insert(rbacRoles).values({
            enterpriseId,
            code: tpl.code,
            name: tpl.name,
            description: tpl.description,
            isSystem: true,
            baseRole: tpl.baseRole,
            permissionsJson: tpl.permissions,
          });
        }
      }
    });
  }

  @Get('rbac/overview')
  async getRbacOverview(@CurrentActor() actor: RequestContextActor) {
    this.assertCanManageAccess(actor);
    await this.ensureSystemRoleTemplates(actor.enterpriseId);

    const enterprisePolicy = await this.dbService.withPlatformRead(async (db) => {
      const [ent] = await db
        .select({
          payrollFourEyesEnabled: enterprises.payrollFourEyesEnabled,
          governanceMode: enterprises.governanceMode,
        })
        .from(enterprises)
        .where(eq(enterprises.id, actor.enterpriseId))
        .limit(1);
      return ent ?? { payrollFourEyesEnabled: false, governanceMode: 'SINGLE_APP_OWNER' };
    });

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [roles, assignments, delegations, empRows, entityRows, deptRows] = await Promise.all([
        db.select().from(rbacRoles).orderBy(desc(rbacRoles.isSystem), rbacRoles.name),
        db.select().from(employeeRoleAssignments).orderBy(desc(employeeRoleAssignments.createdAt)),
        db.select().from(approvalDelegations).orderBy(desc(approvalDelegations.createdAt)),
        db
          .select({
            id: employees.id,
            employeeCode: employees.employeeCode,
            email: employees.email,
            firstName: employees.firstName,
            lastName: employees.lastName,
            role: employees.role,
            jobTitle: employees.jobTitle,
            legalEntityId: employees.legalEntityId,
            departmentId: employees.departmentId,
            status: employees.status,
            ssoSubject: employees.ssoSubject,
          })
          .from(employees),
        db.select({ id: legalEntities.id, code: legalEntities.code, name: legalEntities.name }).from(legalEntities),
        db
          .select({
            id: departments.id,
            code: departments.code,
            name: departments.name,
            parentId: departments.parentId,
            legalEntityId: departments.legalEntityId,
          })
          .from(departments),
      ]);

      return {
        payrollFourEyesEnabled: enterprisePolicy.payrollFourEyesEnabled,
        canToggleFourEyes: Boolean(actor.isCompanyOwner),
        roles,
        assignments,
        delegations,
        employees: empRows,
        legalEntities: entityRows,
        departments: deptRows,
      };
    });
  }

  @Post('rbac/roles')
  async createCustomRole(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    this.assertCanManageAccess(actor);
    const body = validateWithZod(createRoleSchema, rawBody);
    const code = body.code.toUpperCase();

    const privilegedPerms = new Set(['enterprise:manage', 'sso_sync:manage', 'payroll:lock']);
    if (
      body.permissions.some((p) => privilegedPerms.has(p)) &&
      !actor.isCompanyOwner &&
      actor.role !== 'PLATFORM_ADMIN'
    ) {
      throw new ForbiddenException(
        'Chỉ Chủ doanh nghiệp (Company Owner) mới được tạo vai trò chứa quyền quản trị tối cao Enterprise.',
      );
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [created] = await db
        .insert(rbacRoles)
        .values({
          enterpriseId: actor.enterpriseId,
          code,
          name: body.name,
          description: body.description ?? null,
          isSystem: false,
          baseRole: body.baseRole,
          permissionsJson: body.permissions,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'rbac:role_created',
        'rbac_roles',
        created.id,
        { code, name: body.name, permissions: body.permissions },
        headers,
      );
      return created;
    });
  }

  @Patch('rbac/roles/:id')
  async updateCustomRole(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    this.assertCanManageAccess(actor);
    const body = validateWithZod(updateRoleSchema, rawBody);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db.select().from(rbacRoles).where(eq(rbacRoles.id, id)).limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy vai trò.');
      if (existing.isSystem) {
        throw new ForbiddenException('Không thể chỉnh sửa bộ vai trò hệ thống chuẩn.');
      }

      const [updated] = await db
        .update(rbacRoles)
        .set({
          ...(body.name ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.permissions ? { permissionsJson: body.permissions } : {}),
          updatedAt: new Date(),
        })
        .where(eq(rbacRoles.id, id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'rbac:role_updated',
        'rbac_roles',
        id,
        { name: updated.name, permissions: updated.permissionsJson },
        headers,
      );
      return updated;
    });
  }

  @Delete('rbac/roles/:id')
  async deleteCustomRole(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    this.assertCanManageAccess(actor);
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db.select().from(rbacRoles).where(eq(rbacRoles.id, id)).limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy vai trò.');
      if (existing.isSystem) {
        throw new ForbiddenException('Không thể xóa bộ vai trò hệ thống chuẩn.');
      }
      await db.delete(rbacRoles).where(eq(rbacRoles.id, id));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'rbac:role_deleted',
        'rbac_roles',
        id,
        { code: existing.code, name: existing.name },
        headers,
      );
      return { deleted: true, id };
    });
  }

  @Post('rbac/assignments')
  async assignScopedRole(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    this.assertCanManageAccess(actor);
    const body = validateWithZod(assignRoleSchema, rawBody);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [targetEmp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, body.employeeId))
        .limit(1);
      if (!targetEmp) throw new BadRequestException('Không tìm thấy nhân sự.');

      const [roleDef] = await db
        .select()
        .from(rbacRoles)
        .where(eq(rbacRoles.id, body.roleId))
        .limit(1);
      if (!roleDef) throw new BadRequestException('Không tìm thấy vai trò.');

      // ADR-0005 Q13: Only Company Owner can assign/modify TENANT_ADMIN or ENTERPRISE-wide privileges
      if (
        (roleDef.code === 'TENANT_ADMIN' ||
          targetEmp.role === 'TENANT_ADMIN' ||
          body.scopeType === 'ENTERPRISE') &&
        !actor.isCompanyOwner &&
        actor.role !== 'PLATFORM_ADMIN'
      ) {
        throw new ForbiddenException(
          'Chỉ Chủ doanh nghiệp (Company Owner) mới được cấp hoặc thay đổi quyền phạm vi toàn Enterprise.',
        );
      }

      if (body.scopeType === 'LEGAL_ENTITIES') {
        if (body.legalEntityIds.length === 0) {
          throw new BadRequestException('Vui lòng chọn ít nhất 1 công ty thành viên cho phạm vi Pháp nhân.');
        }
        if (
          !actor.isCompanyOwner &&
          actor.role !== 'TENANT_ADMIN' &&
          actor.role !== 'PLATFORM_ADMIN' &&
          body.legalEntityIds.some((leId) => !actor.allowedLegalEntityIds.includes(leId))
        ) {
          throw new ForbiddenException('Không được phân quyền vượt quá các Pháp nhân bạn đang phụ trách.');
        }
      }
      if (body.scopeType === 'DEPARTMENT_SUBTREE' && !body.departmentId) {
        throw new BadRequestException('Vui lòng chọn phòng ban gốc cho phạm vi Cây phòng ban.');
      }

      const [created] = await db
        .insert(employeeRoleAssignments)
        .values({
          enterpriseId: actor.enterpriseId,
          employeeId: body.employeeId,
          roleId: body.roleId,
          scopeType: body.scopeType,
          legalEntityIds: body.legalEntityIds,
          departmentId: body.departmentId ?? null,
          assignedBy: actor.email,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'rbac:assignment_created',
        'employee_role_assignments',
        created.id,
        {
          targetEmail: targetEmp.email,
          roleCode: roleDef.code,
          scopeType: body.scopeType,
          legalEntityIds: body.legalEntityIds,
          departmentId: body.departmentId ?? null,
        },
        headers,
      );
      return created;
    });
  }

  @Delete('rbac/assignments/:id')
  async removeScopedRole(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    this.assertCanManageAccess(actor);
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(employeeRoleAssignments)
        .where(eq(employeeRoleAssignments.id, id))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy phân công vai trò.');

      const [roleDef] = await db
        .select()
        .from(rbacRoles)
        .where(eq(rbacRoles.id, existing.roleId))
        .limit(1);
      if (roleDef?.code === 'TENANT_ADMIN' && !actor.isCompanyOwner) {
        throw new ForbiddenException('Chỉ Chủ doanh nghiệp mới được thu hồi quyền Quản trị toàn Enterprise.');
      }

      await db.delete(employeeRoleAssignments).where(eq(employeeRoleAssignments.id, id));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'rbac:assignment_deleted',
        'employee_role_assignments',
        id,
        { employeeId: existing.employeeId, roleCode: roleDef?.code },
        headers,
      );
      return { deleted: true, id };
    });
  }

  @Post('rbac/delegations')
  async createDelegation(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createDelegationSchema, rawBody);
    if (body.endsAt < body.startsAt) {
      throw new BadRequestException('Ngày kết thúc ủy quyền phải lớn hơn hoặc bằng ngày bắt đầu.');
    }

    const delegatorId = body.delegatorEmployeeId ?? actor.employeeId;
    if (!delegatorId) {
      throw new BadRequestException('Không xác định được người ủy quyền.');
    }
    if (delegatorId === body.delegateEmployeeId) {
      throw new BadRequestException('Không thể tự ủy quyền cho chính mình.');
    }

    // Either Tenant Admin OR the delegating manager themselves can create a delegation
    const isAdmin = authorizeAction(actor, 'entity:manage', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: actor.legalEntityId,
    }).allowed;
    const isSelfManager =
      delegatorId === actor.employeeId &&
      authorizeAction(actor, 'leave:approve', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: actor.legalEntityId,
        departmentId: actor.departmentId,
      }).allowed;

    if (!isAdmin && !isSelfManager) {
      throw new ForbiddenException('Chỉ Quản trị viên hoặc Trưởng bộ phận mới được tạo ủy quyền duyệt đơn.');
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [delegator] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, delegatorId))
        .limit(1);
      if (!delegator) throw new BadRequestException('Không tìm thấy người ủy quyền.');

      const deptId = body.departmentId ?? delegator.departmentId;
      if (!deptId) {
        throw new BadRequestException('Vui lòng chọn phòng ban áp dụng ủy quyền.');
      }

      if (!isAdmin) {
        const allowedDepts =
          actor.allowedDepartmentIds && actor.allowedDepartmentIds.length > 0
            ? actor.allowedDepartmentIds
            : actor.departmentId
              ? [actor.departmentId]
              : [];
        if (!allowedDepts.includes(deptId)) {
          throw new ForbiddenException(
            'Trưởng bộ phận chỉ được ủy quyền duyệt đơn trong phạm vi phòng ban trực thuộc mình.',
          );
        }
      }

      const [created] = await db
        .insert(approvalDelegations)
        .values({
          enterpriseId: actor.enterpriseId,
          delegatorEmployeeId: delegatorId,
          delegateEmployeeId: body.delegateEmployeeId,
          departmentId: deptId,
          startsAt: body.startsAt,
          endsAt: body.endsAt,
          reason: body.reason,
          active: true,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'rbac:delegation_created',
        'approval_delegations',
        created.id,
        {
          delegatorEmployeeId: delegatorId,
          delegateEmployeeId: body.delegateEmployeeId,
          departmentId: deptId,
          startsAt: body.startsAt,
          endsAt: body.endsAt,
        },
        headers,
      );
      return created;
    });
  }

  @Delete('rbac/delegations/:id')
  async revokeDelegation(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [existing] = await db
        .select()
        .from(approvalDelegations)
        .where(and(eq(approvalDelegations.id, id), eq(approvalDelegations.enterpriseId, actor.enterpriseId)))
        .limit(1);
      if (!existing) throw new BadRequestException('Không tìm thấy bản ghi ủy quyền.');

      const isAdmin = authorizeAction(actor, 'entity:manage', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: actor.legalEntityId,
      }).allowed;
      if (!isAdmin && existing.delegatorEmployeeId !== actor.employeeId) {
        throw new ForbiddenException('Bạn không có quyền thu hồi ủy quyền này.');
      }

      await db
        .update(approvalDelegations)
        .set({ active: false })
        .where(eq(approvalDelegations.id, id));

      await this.actorResolver.recordAudit(
        db,
        actor,
        'rbac:delegation_revoked',
        'approval_delegations',
        id,
        { delegateEmployeeId: existing.delegateEmployeeId },
        headers,
      );
      return { revoked: true, id };
    });
  }

  /**
   * ADR-0005 Q6 & Q13: Only Company Owner may toggle configurable 4-Eyes Payroll Lock policy.
   */
  @Patch('enterprise-policy')
  async updateEnterprisePolicy(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    if (!actor.isCompanyOwner) {
      throw new ForbiddenException(
        'Chỉ Chủ doanh nghiệp (Company Owner) mới được thay đổi chính sách bảo mật Khóa bảng lương 2 người (4-Eyes).',
      );
    }
    const body = validateWithZod(enterprisePolicySchema, rawBody);

    await this.dbService.withPlatformRead(async (db) => {
      await db
        .update(enterprises)
        .set({ payrollFourEyesEnabled: body.payrollFourEyesEnabled })
        .where(eq(enterprises.id, actor.enterpriseId));
    });

    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await this.actorResolver.recordAudit(
        db,
        actor,
        'enterprise_policy:update',
        'enterprises',
        actor.enterpriseId,
        { payrollFourEyesEnabled: body.payrollFourEyesEnabled },
        headers,
      );
    });

    return { payrollFourEyesEnabled: body.payrollFourEyesEnabled };
  }
}
