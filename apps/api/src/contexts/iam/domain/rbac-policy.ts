import type {
  DataScope,
  GuidedAccessRequestError,
  Permission,
  RequestContextActor,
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

const ROLE_SCOPE: Record<SystemRole, DataScope> = {
  PLATFORM_ADMIN: 'PLATFORM',
  TENANT_ADMIN: 'ENTERPRISE',
  ENTITY_HR_ADMIN: 'LEGAL_ENTITY',
  PAYROLL_ADMIN: 'LEGAL_ENTITY',
  LINE_MANAGER: 'DEPARTMENT',
  EMPLOYEE: 'SELF',
};

const ROLE_PERMISSIONS: Record<SystemRole, ReadonlySet<Permission>> = {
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

export function getRoleScope(role: SystemRole): DataScope {
  return ROLE_SCOPE[role];
}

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

  if (!ROLE_PERMISSIONS[actor.role].has(permission)) {
    return deny(`Vai trò ${actor.role} chưa được cấp quyền "${permission}".`);
  }

  const scope = ROLE_SCOPE[actor.role];
  if (scope === 'PLATFORM') {
    return { allowed: true };
  }

  if (actor.enterpriseId !== target.enterpriseId) {
    return deny('Không thể truy cập dữ liệu ngoài phạm vi Enterprise.');
  }

  if (scope === 'ENTERPRISE') {
    return { allowed: true };
  }

  if (scope === 'LEGAL_ENTITY') {
    if (target.legalEntityId && !actor.allowedLegalEntityIds.includes(target.legalEntityId)) {
      return deny('Bạn chỉ có quyền thao tác trong Pháp nhân được phân công.');
    }
    return { allowed: true };
  }

  if (scope === 'DEPARTMENT') {
    if (permission === 'payslip:read_self' || permission === 'leave:request') {
      if (target.employeeId && target.employeeId !== actor.employeeId) {
        return deny('Chỉ được truy cập hồ sơ cá nhân của chính bạn.');
      }
      return { allowed: true };
    }
    if (target.departmentId && actor.departmentId && target.departmentId !== actor.departmentId) {
      return deny('Quản lý trực tiếp chỉ được duyệt/xem nhân sự trong phòng ban phụ trách.');
    }
    return { allowed: true };
  }

  // SELF scope
  if (target.employeeId && target.employeeId !== actor.employeeId) {
    return deny('Nhân viên chỉ có quyền xem dữ liệu của chính mình.');
  }
  return { allowed: true };
}
