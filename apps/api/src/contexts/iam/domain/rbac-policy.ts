import type {
  DataScope,
  GuidedAccessRequestError,
  Permission,
  RequestContextActor,
  ScopedRoleGrant,
  SystemRole,
} from '@qhrm/shared';

export interface ResourceTarget {
  enterpriseId: string;
  legalEntityId?: string | null;
  departmentId?: string | null;
  employeeId?: string | null;
}

export interface AuthorizationDecision {
  allowed: boolean;
  guidedError?: GuidedAccessRequestError;
}

const DELEGATABLE_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'leave:approve',
  'attendance:read',
]);

const ROLE_SCOPE: Record<SystemRole, DataScope> = {
  PLATFORM_ADMIN: 'PLATFORM',
  TENANT_ADMIN: 'ENTERPRISE',
  ENTITY_HR_ADMIN: 'LEGAL_ENTITY',
  PAYROLL_ADMIN: 'LEGAL_ENTITY',
  LINE_MANAGER: 'DEPARTMENT',
  EMPLOYEE: 'SELF',
};

export const ROLE_PERMISSIONS: Record<SystemRole, ReadonlySet<Permission>> = {
  PLATFORM_ADMIN: new Set<Permission>([
    'enterprise:manage',
    'entity:read',
    'sso_sync:manage',
  ]),
  TENANT_ADMIN: new Set<Permission>([
    'entity:manage',
    'entity:read',
    'employee:read',
    'employee:write',
    'employee:transfer',
    'contract:read',
    'contract:write',
    'attendance:read',
    'attendance:write',
    'attendance:close',
    'leave:request',
    'leave:approve',
    'payroll:read',
    'payroll:calculate',
    'payroll:review',
    'payroll:approve',
    'payroll:lock',
    'payslip:read_self',
    'policy:manage',
    'sso_sync:manage',
  ]),
  ENTITY_HR_ADMIN: new Set<Permission>([
    'entity:read',
    'employee:read',
    'employee:write',
    'contract:read',
    'contract:write',
    'attendance:read',
    'attendance:write',
    'attendance:close',
    'leave:request',
    'leave:approve',
    'payslip:read_self',
    'sso_sync:manage',
  ]),
  PAYROLL_ADMIN: new Set<Permission>([
    'entity:read',
    'employee:read',
    'contract:read',
    'attendance:read',
    'payroll:read',
    'payroll:calculate',
    'payroll:review',
    'payslip:read_self',
    'policy:manage',
  ]),
  LINE_MANAGER: new Set<Permission>([
    'entity:read',
    'employee:read',
    'attendance:read',
    'leave:request',
    'leave:approve',
    'payslip:read_self',
  ]),
  EMPLOYEE: new Set<Permission>([
    'entity:read',
    'attendance:read',
    'leave:request',
    'payslip:read_self',
  ]),
};

export interface BuiltInRoleTemplate {
  code: string;
  name: string;
  description: string;
  baseRole: SystemRole;
  permissions: Permission[];
}

export const BUILT_IN_ROLE_TEMPLATES: readonly BuiltInRoleTemplate[] = [
  {
    code: 'TENANT_ADMIN',
    name: 'Chủ doanh nghiệp / Quản trị hệ thống',
    description: 'Toàn quyền quản trị tất cả pháp nhân, nhân sự, chấm công, tiền lương và phân quyền.',
    baseRole: 'TENANT_ADMIN',
    permissions: Array.from(ROLE_PERMISSIONS.TENANT_ADMIN),
  },
  {
    code: 'ENTITY_HR_ADMIN',
    name: 'Quản trị Nhân sự (HR)',
    description: 'Quản lý hồ sơ nhân sự, hợp đồng, kho tài liệu, chấm công và duyệt phép trong các công ty được phân công.',
    baseRole: 'ENTITY_HR_ADMIN',
    permissions: Array.from(ROLE_PERMISSIONS.ENTITY_HR_ADMIN),
  },
  {
    code: 'PAYROLL_ADMIN',
    name: 'Chuyên viên C&B / Tiền lương',
    description: 'Tính lương, rà soát bảng lương, cấu hình chính sách thuế/BHXH và xuất báo cáo trong các công ty được phân công.',
    baseRole: 'PAYROLL_ADMIN',
    permissions: Array.from(ROLE_PERMISSIONS.PAYROLL_ADMIN),
  },
  {
    code: 'LINE_MANAGER',
    name: 'Trưởng bộ phận / Quản lý trực tiếp',
    description: 'Xem đội nhóm, chấm công và duyệt đơn nghỉ phép/tăng ca cho phòng ban và toàn bộ nhóm trực thuộc (ẩn lương/CCCD).',
    baseRole: 'LINE_MANAGER',
    permissions: Array.from(ROLE_PERMISSIONS.LINE_MANAGER),
  },
  {
    code: 'EMPLOYEE',
    name: 'Nhân viên (ESS)',
    description: 'Chấm công, gửi đơn nghỉ phép, xác nhận công tháng và xem phiếu lương cá nhân.',
    baseRole: 'EMPLOYEE',
    permissions: Array.from(ROLE_PERMISSIONS.EMPLOYEE),
  },
];

export function getRoleScope(role: SystemRole): DataScope {
  return ROLE_SCOPE[role];
}

/**
 * Pure cycle-safe BFS collecting a root set of department IDs plus all descendant
 * sub-departments (`departments.parent_id`) for multi-tier Division/Department Managers.
 */
export function collectDepartmentSubtree(
  rootDepartmentIds: ReadonlyArray<string>,
  allDepartments: ReadonlyArray<{ id: string; parentId: string | null }>,
): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const dept of allDepartments) {
    if (!dept.parentId) continue;
    const list = childrenByParent.get(dept.parentId) ?? [];
    list.push(dept.id);
    childrenByParent.set(dept.parentId, list);
  }

  const visited = new Set<string>();
  const queue: string[] = [];
  for (const rootId of rootDepartmentIds) {
    if (rootId && !visited.has(rootId)) {
      visited.add(rootId);
      queue.push(rootId);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByParent.get(current) ?? [];
    for (const childId of children) {
      if (!visited.has(childId)) {
        visited.add(childId);
        queue.push(childId);
      }
    }
  }

  return Array.from(visited);
}

function grantMatchesTarget(
  actor: RequestContextActor,
  grant: ScopedRoleGrant,
  permission: Permission,
  target: ResourceTarget,
): boolean {
  if (!grant.permissions.includes(permission)) return false;

  if (permission === 'payslip:read_self' || permission === 'leave:request') {
    if (target.employeeId && target.employeeId !== actor.employeeId) {
      return false;
    }
  }

  switch (grant.scopeType) {
    case 'ENTERPRISE':
      return true;
    case 'LEGAL_ENTITIES':
      if (!target.legalEntityId) return grant.legalEntityIds.length > 0;
      return grant.legalEntityIds.includes(target.legalEntityId);
    case 'DEPARTMENT_SUBTREE':
      if (permission === 'payslip:read_self' || permission === 'leave:request') {
        return !target.employeeId || target.employeeId === actor.employeeId;
      }
      if (!target.departmentId) return grant.departmentIds.length > 0;
      return grant.departmentIds.includes(target.departmentId);
    case 'SELF':
      return !target.employeeId || target.employeeId === actor.employeeId;
  }
}

/**
 * Evaluates Hybrid RBAC + Multi-Scope Scoped Union + Time-Bounded Delegation (ADR-0005 Q5/Q12):
 * - Every `(role, scope)` binding is checked independently so dual-hat roles NEVER cross-bleed scopes.
 * - Time-bounded approval delegations strictly grant `leave:approve` & `attendance:read` in the
 *   delegated department subtree — never payroll, compensation, or admin actions.
 */
export function authorizeAction(
  actor: RequestContextActor,
  permission: Permission,
  target: ResourceTarget,
): AuthorizationDecision {
  const deny = (message: string): AuthorizationDecision => ({
    allowed: false,
    guidedError: {
      code: 'FORBIDDEN_SCOPE',
      message,
      action: permission,
      routeTo: actor.role === 'TENANT_ADMIN' ? 'GLOBAL_ADMIN' : 'COMPANY_OWNER',
    },
  });

  const baseScope = ROLE_SCOPE[actor.role];
  if (baseScope === 'PLATFORM' && ROLE_PERMISSIONS[actor.role].has(permission)) {
    return { allowed: true };
  }

  if (actor.enterpriseId !== target.enterpriseId) {
    return deny('Không thể truy cập dữ liệu ngoài phạm vi Enterprise.');
  }

  // 1. Check explicit multi-role / custom-role scoped grants (Scoped Union — Q12)
  if (actor.scopedGrants && actor.scopedGrants.length > 0) {
    for (const grant of actor.scopedGrants) {
      if (grantMatchesTarget(actor, grant, permission, target)) {
        return { allowed: true };
      }
    }
  }

  // 2. Check active time-bounded approval delegations (strictly approval + attendance read — Q12)
  if (
    DELEGATABLE_PERMISSIONS.has(permission) &&
    actor.delegatedDepartmentIds &&
    actor.delegatedDepartmentIds.length > 0
  ) {
    if (!target.departmentId || actor.delegatedDepartmentIds.includes(target.departmentId)) {
      return { allowed: true };
    }
  }

  // 3. Evaluate primary base system role
  if (!ROLE_PERMISSIONS[actor.role].has(permission)) {
    return deny(`Vai trò ${actor.role} chưa được cấp quyền "${permission}".`);
  }

  if (baseScope === 'ENTERPRISE') {
    return { allowed: true };
  }

  if (baseScope === 'LEGAL_ENTITY') {
    if (target.legalEntityId && !actor.allowedLegalEntityIds.includes(target.legalEntityId)) {
      return deny('Bạn chỉ có quyền thao tác trong Pháp nhân được phân công.');
    }
    return { allowed: true };
  }

  if (baseScope === 'DEPARTMENT') {
    if (permission === 'payslip:read_self' || permission === 'leave:request') {
      if (target.employeeId && target.employeeId !== actor.employeeId) {
        return deny('Chỉ được truy cập hồ sơ cá nhân của chính bạn.');
      }
      return { allowed: true };
    }
    const allowedDepts =
      actor.allowedDepartmentIds && actor.allowedDepartmentIds.length > 0
        ? actor.allowedDepartmentIds
        : actor.departmentId
          ? [actor.departmentId]
          : [];
    const isSelfTarget = Boolean(target.employeeId && target.employeeId === actor.employeeId);
    if (!isSelfTarget) {
      if (target.legalEntityId && !actor.allowedLegalEntityIds.includes(target.legalEntityId)) {
        return deny('Quản lý trực tiếp không có quyền truy cập Pháp nhân khác.');
      }
      if (target.departmentId) {
        if (allowedDepts.length === 0 || !allowedDepts.includes(target.departmentId)) {
          return deny('Quản lý trực tiếp chỉ được duyệt/xem nhân sự trong phòng ban và nhóm trực thuộc.');
        }
      } else if (target.employeeId && allowedDepts.length === 0) {
        return deny('Tài khoản Quản lý chưa được gán phòng ban phụ trách.');
      }
    }
    return { allowed: true };
  }

  // SELF scope
  if (target.employeeId && target.employeeId !== actor.employeeId) {
    return deny('Nhân viên chỉ có quyền xem dữ liệu của chính mình.');
  }
  return { allowed: true };
}

/**
 * Checks whether an actor is allowed to view sensitive PII (CCCD, bank account) and
 * compensation/contracts for a given employee target (ADR-0005 Q7).
 */
export function canViewEmployeeSensitivePii(
  actor: RequestContextActor,
  target: { enterpriseId: string; legalEntityId: string; employeeId: string },
): boolean {
  if (actor.employeeId === target.employeeId) return true;
  if (actor.role === 'TENANT_ADMIN' || actor.role === 'PLATFORM_ADMIN') return true;
  const hasEntityHrOrPayroll =
    (actor.role === 'ENTITY_HR_ADMIN' || actor.role === 'PAYROLL_ADMIN') &&
    actor.allowedLegalEntityIds.includes(target.legalEntityId);
  if (hasEntityHrOrPayroll) return true;

  return authorizeAction(actor, 'contract:read', {
    enterpriseId: target.enterpriseId,
    legalEntityId: target.legalEntityId,
    employeeId: target.employeeId,
  }).allowed;
}
