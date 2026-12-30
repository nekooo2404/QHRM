export type SystemRole =
  | 'PLATFORM_ADMIN'
  | 'TENANT_ADMIN'
  | 'ENTITY_HR_ADMIN'
  | 'PAYROLL_ADMIN'
  | 'LINE_MANAGER'
  | 'EMPLOYEE';

export type DataScope = 'PLATFORM' | 'ENTERPRISE' | 'LEGAL_ENTITY' | 'DEPARTMENT' | 'SELF';

export type Permission =
  | 'enterprise:manage'
  | 'entity:manage'
  | 'entity:read'
  | 'employee:read'
  | 'employee:write'
  | 'employee:transfer'
  | 'contract:read'
  | 'contract:write'
  | 'attendance:read'
  | 'attendance:write'
  | 'attendance:close'
  | 'leave:request'
  | 'leave:approve'
  | 'payroll:read'
  | 'payroll:calculate'
  | 'payroll:review'
  | 'payroll:approve'
  | 'payroll:lock'
  | 'payslip:read_self'
  | 'policy:manage'
  | 'sso_sync:manage';

export type HrmModuleCode = 'CORE_HR' | 'ATTENDANCE_LEAVE' | 'PAYROLL' | 'MULTI_ENTITY';

export type SubscriptionState = 'ACTIVE' | 'GRACE_PERIOD' | 'READ_ONLY' | 'SUSPENDED';

export interface EntitlementSnapshot {
  tenantSlug: string;
  productCode: string;
  governanceMode: 'SINGLE_APP_OWNER' | 'MULTI_APP_DELEGATED';
  subscriptionState: SubscriptionState;
  seatLimit: number;
  activeSeats: number;
  expiresAt: string;
  graceEndsAt: string;
  allowedModules: HrmModuleCode[];
  allowedEmailDomains: string[];
}

export type HrmIdentityEventType =
  | 'EMPLOYEE_CREATED'
  | 'EMPLOYEE_UPDATED'
  | 'EMPLOYEE_TERMINATED'
  | 'EMPLOYEE_REACTIVATED';

export interface HrmIdentityEventPayload {
  operationId: string;
  tenantSlug: string;
  employeeCode: string;
  sourceVersion: number;
  eventType: HrmIdentityEventType;
  email: string;
  firstName: string;
  lastName: string;
}

export type PayrollRunStatus = 'DRAFT' | 'CALCULATED' | 'REVIEWED' | 'APPROVED' | 'LOCKED';

export type ContractType =
  | 'PROBATION'
  | 'FIXED_TERM_12M'
  | 'FIXED_TERM_36M'
  | 'INDEFINITE';

export type ApprovalRequestType =
  | 'LEAVE'
  | 'OVERTIME'
  | 'ATTENDANCE_CORRECTION'
  | 'EARLY_ARRIVAL'
  | 'LATE_DEPARTURE'
  | 'ATTENDANCE_CLAIM';

export type HrDocumentCategory =
  | 'CONTRACT'
  | 'CONTRACT_ADDENDUM'
  | 'CONTRACT_RENEWAL'
  | 'SALARY_DECISION'
  | 'APPOINTMENT_DECISION'
  | 'OFFBOARDING_DOSSIER'
  | 'ID_CARD';

export type AttendanceConfirmationStatus =
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'CLAIMED'
  | 'RESOLVED';

export type PayslipPasswordRule = 'CCCD' | 'PHONE' | 'EMPLOYEE_CODE' | 'CUSTOM_PREFIX_CCCD';

export type LeaveCategory = 'ANNUAL_PAID' | 'UNPAID' | 'SICK' | 'MATERNITY' | 'WEDDING_BEREAVEMENT';

export type ApprovalStatus = 'PENDING_MANAGER' | 'PENDING_HR' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export type OutboxStatus = 'PENDING' | 'SENT' | 'RETRYING' | 'DLQ';

export interface RequestContextActor {
  userId: string;
  email: string;
  displayName: string;
  role: SystemRole;
  enterpriseId: string;
  enterpriseSlug: string;
  legalEntityId: string | null; // null means Group View across all legal entities in Enterprise
  allowedLegalEntityIds: string[];
  departmentId: string | null;
  employeeId: string | null;
}

export interface GuidedAccessRequestError {
  code: 'ENTITLEMENT_REQUIRED' | 'SUBSCRIPTION_READ_ONLY' | 'FORBIDDEN_SCOPE';
  message: string;
  moduleCode?: HrmModuleCode;
  action: string;
  routeTo: 'COMPANY_OWNER' | 'APP_ADMIN' | 'GLOBAL_ADMIN';
}
