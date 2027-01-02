import { z } from 'zod';
export * from './oidc-pkce';

export type SystemRole =
  | 'PLATFORM_ADMIN'
  | 'TENANT_ADMIN'
  | 'ENTITY_HR_ADMIN'
  | 'PAYROLL_ADMIN'
  | 'LINE_MANAGER'
  | 'EMPLOYEE';

export type DataScope = 'PLATFORM' | 'ENTERPRISE' | 'LEGAL_ENTITY' | 'DEPARTMENT' | 'SELF';
export type AssignmentScopeType = 'ENTERPRISE' | 'LEGAL_ENTITIES' | 'DEPARTMENT_SUBTREE' | 'SELF';

export interface ScopedRoleGrant {
  roleCode: string;
  roleName: string;
  permissions: Permission[];
  scopeType: AssignmentScopeType;
  legalEntityIds: string[];
  departmentIds: string[];
}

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

export type HrmModuleCode =
  | 'CORE_HR'
  | 'ATTENDANCE_LEAVE'
  | 'PAYROLL'
  | 'MULTI_ENTITY'
  | 'MOBILE_ATTENDANCE'
  | 'LIFECYCLE_DOCS'
  | 'WORKFLOW_NOTIFICATIONS'
  | 'FLEX_PAYROLL'
  | 'ANALYTICS'
  | 'PERFORMANCE_KPI'
  | 'HARDWARE_ADMS'
  | 'AI_ASSISTANT';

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
export type PayrollCalculationMode = 'GROSS_TO_NET' | 'NET_TO_GROSS';
export type PayrollRunType = 'MONTHLY' | 'THIRTEENTH_MONTH' | 'ANNUAL_TAX_SETTLEMENT';
export type BankUncTemplate = 'VCB' | 'TCB' | 'BIDV';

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
  | 'ID_CARD'
  | 'DEPENDENT_DOC';

export type EmployeeGender = 'MALE' | 'FEMALE' | 'OTHER';
export type DependentRelationship = 'CHILD' | 'SPOUSE' | 'PARENT' | 'OTHER';
export type OcrDocumentType = 'CCCD' | 'DEPENDENT_DOC';
export type OcrExtractionSource = 'CCCD_QR' | 'CCCD_MRZ' | 'LOCAL_TESSERACT' | 'VISION_AI' | 'MANUAL_FALLBACK';

export type AttendanceConfirmationStatus =
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'CLAIMED'
  | 'RESOLVED';

export type PayslipPasswordRule = 'CCCD' | 'PHONE' | 'EMPLOYEE_CODE' | 'CUSTOM_PREFIX_CCCD';
export type EmailDeliveryStatus = 'QUEUED' | 'SENT' | 'FAILED' | 'BOUNCED';
export type LeaveCategory = 'ANNUAL_PAID' | 'UNPAID' | 'SICK' | 'MATERNITY' | 'WEDDING_BEREAVEMENT';
export type ApprovalStatus =
  | 'PENDING_MANAGER'
  | 'PENDING_HR'
  | 'PENDING_ADMIN'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';

export type ApprovalStepApproverType =
  | 'LINE_MANAGER'
  | 'ENTITY_HR_ADMIN'
  | 'PAYROLL_ADMIN'
  | 'TENANT_ADMIN'
  | 'SPECIFIC_EMPLOYEE';

export interface ApprovalWorkflowStep {
  approverType: ApprovalStepApproverType;
  approverEmployeeId?: string;
  label?: string;
}

export interface ApprovalDecisionEntry {
  stepIndex: number;
  approverType: ApprovalStepApproverType;
  decidedByEmail: string;
  decidedByName: string;
  decision: 'APPROVE' | 'REJECT';
  comment?: string;
  decidedAt: string;
}

export type NotificationCategory = 'APPROVAL' | 'ATTENDANCE' | 'PAYROLL' | 'SYSTEM';
export type NotificationChannelType = 'ZALO_ZNS' | 'TELEGRAM' | 'SLACK' | 'MS_TEAMS';
export type CheckInVerificationStatus =
  | 'VERIFIED'
  | 'FLAGGED_OUT_OF_ZONE'
  | 'APPROVED_EXCEPTION'
  | 'REMOTE';
export type OutboxStatus = 'PENDING' | 'SENT' | 'RETRYING' | 'DLQ';
export type VietnamWageRegion = 'I' | 'II' | 'III' | 'IV';
export type AttendancePeriodStatus = 'OPEN' | 'CLOSED' | 'REOPENED';
export type PayrollAdjustmentType = 'BONUS' | 'COMMISSION' | 'RETRO_PAY' | 'ADVANCE_RECOVERY' | 'DEDUCTION';
export type PayrollAdjustmentDirection = 'ADDITION' | 'DEDUCTION';
export type PayrollAdjustmentTaxTreatment = 'TAXABLE' | 'NON_TAXABLE';
export type PayrollAdjustmentStatus = 'PENDING' | 'APPLIED' | 'CANCELLED';

export interface RequestContextActor {
  userId: string;
  email: string;
  displayName: string;
  role: SystemRole;
  isCompanyOwner?: boolean;
  isAppAdmin?: boolean;
  enterpriseId: string;
  enterpriseSlug: string;
  legalEntityId: string | null; // null means Group View across all legal entities in Enterprise
  allowedLegalEntityIds: string[];
  allowedDepartmentIds?: string[];
  delegatedDepartmentIds?: string[];
  scopedGrants?: ScopedRoleGrant[];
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

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

// ============================================================================
// Shared Zod Validation Schemas (End-to-End API + Web Contract)
// ============================================================================

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const systemRoleSchema = z.enum([
  'PLATFORM_ADMIN',
  'TENANT_ADMIN',
  'ENTITY_HR_ADMIN',
  'PAYROLL_ADMIN',
  'LINE_MANAGER',
  'EMPLOYEE',
]);

export const contractTypeSchema = z.enum([
  'PROBATION',
  'FIXED_TERM_12M',
  'FIXED_TERM_36M',
  'INDEFINITE',
]);

export const hrDocumentCategorySchema = z.enum([
  'CONTRACT',
  'CONTRACT_ADDENDUM',
  'CONTRACT_RENEWAL',
  'SALARY_DECISION',
  'APPOINTMENT_DECISION',
  'OFFBOARDING_DOSSIER',
  'ID_CARD',
  'DEPENDENT_DOC',
]);

export const employeeGenderSchema = z.enum(['MALE', 'FEMALE', 'OTHER']);
export const dependentRelationshipSchema = z.enum(['CHILD', 'SPOUSE', 'PARENT', 'OTHER']);
export const ocrDocumentTypeSchema = z.enum(['CCCD', 'DEPENDENT_DOC']);

export const approvalRequestTypeSchema = z.enum([
  'LEAVE',
  'OVERTIME',
  'ATTENDANCE_CORRECTION',
  'EARLY_ARRIVAL',
  'LATE_DEPARTURE',
  'ATTENDANCE_CLAIM',
]);

export const leaveCategorySchema = z.enum([
  'ANNUAL_PAID',
  'UNPAID',
  'SICK',
  'MATERNITY',
  'WEDDING_BEREAVEMENT',
]);

export const payrollRunStatusSchema = z.enum([
  'DRAFT',
  'CALCULATED',
  'REVIEWED',
  'APPROVED',
  'LOCKED',
]);

export const payslipPasswordRuleSchema = z.enum([
  'CCCD',
  'PHONE',
  'EMPLOYEE_CODE',
  'CUSTOM_PREFIX_CCCD',
]);

export const createEmployeeSchema = z.object({
  legalEntityId: z.string().uuid(),
  departmentId: z.string().uuid(),
  employeeCode: z.string().trim().min(2).max(48),
  email: z.string().trim().email().max(180),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  jobTitle: z.string().trim().min(2).max(140),
  role: systemRoleSchema.optional(),
  dependentsCount: z.coerce.number().int().min(0).max(20).optional(),
  baseSalaryVnd: z.coerce.number().int().min(1_000_000).max(2_000_000_000),
  insuranceSalaryVnd: z.coerce.number().int().min(0).max(2_000_000_000).optional(),
  taxableAllowanceVnd: z.coerce.number().int().min(0).max(500_000_000).optional(),
  nonTaxableAllowanceVnd: z.coerce.number().int().min(0).max(500_000_000).optional(),
  contractType: contractTypeSchema,
  nationalId: z
    .string()
    .trim()
    .regex(/^\d{9,12}$/, 'CCCD/CMND bắt buộc và phải gồm 9–12 chữ số'),
  dateOfBirth: z.string().regex(isoDateRegex, 'Ngày sinh phải có định dạng YYYY-MM-DD').nullable().optional(),
  gender: employeeGenderSchema.nullable().optional(),
  permanentAddress: z.string().trim().max(500).nullable().optional(),
  nationalIdIssueDate: z.string().regex(isoDateRegex, 'Ngày cấp CCCD phải có định dạng YYYY-MM-DD').nullable().optional(),
  nationalIdIssuePlace: z.string().trim().max(200).nullable().optional(),
  phone: z
    .string()
    .trim()
    .regex(/^0\d{9,10}$/, 'Số điện thoại Việt Nam bắt buộc và phải gồm 10–11 chữ số bắt đầu bằng 0'),
  bankName: z.enum(['VCB', 'TCB', 'BIDV', 'ACB', 'VPB', 'MB', 'OTHER']).optional(),
  bankAccountNumber: z.string().trim().max(64).optional(),
  bankBranch: z.string().trim().max(120).optional(),
});

export const emailWebhookEventSchema = z.object({
  enterpriseId: z.string().uuid(),
  messageId: z.string().trim().min(2).max(180),
  event: z.enum(['DELIVERED', 'BOUNCED', 'COMPLAINED']),
  reason: z.string().trim().max(500).optional(),
});

export const transferEmployeeSchema = z.object({
  toLegalEntityId: z.string().uuid(),
  toDepartmentId: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export const offboardEmployeeSchema = z.object({
  terminationReason: z.string().trim().min(3).max(500),
  terminatedAt: z.string().regex(isoDateRegex).optional(),
});

export const uploadDocumentSchema = z.object({
  employeeId: z.string().uuid(),
  category: hrDocumentCategorySchema,
  fileName: z.string().trim().min(3).max(255),
  mimeType: z.string().trim().min(3).max(120),
  // Max ~10MB binary (~13.4MB base64)
  contentBase64: z.string().min(4).max(14_000_000),
});

export const checkInSchema = z.object({
  time: z.string().regex(hhmmRegex).optional(),
  workDate: z.string().regex(isoDateRegex).optional(),
  mode: z.enum(['IN', 'OUT']).optional(),
});

export const submitApprovalRequestSchema = z.object({
  requestType: approvalRequestTypeSchema,
  leaveCategory: leaveCategorySchema.optional(),
  startDate: z.string().regex(isoDateRegex),
  endDate: z.string().regex(isoDateRegex),
  daysOrHours: z.coerce.number().positive().max(365),
  reason: z.string().trim().min(3).max(500),
});

export const decideApprovalRequestSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  rejectionReason: z.string().trim().max(500).optional(),
});

export const claimAttendanceSchema = z.object({
  workDate: z.string().regex(isoDateRegex),
  period: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  reason: z.string().trim().min(3).max(500),
});

export const calculatePayrollRunSchema = z.object({
  legalEntityId: z.string().uuid(),
  periodYear: z.coerce.number().int().min(2020).max(2100),
  periodMonth: z.coerce.number().int().min(1).max(12),
  standardWorkDays: z.coerce.number().int().min(1).max(31).optional(),
  calculationMode: z.enum(['GROSS_TO_NET', 'NET_TO_GROSS']).optional(),
  runType: z.enum(['MONTHLY', 'THIRTEENTH_MONTH', 'ANNUAL_TAX_SETTLEMENT']).optional(),
});

export const transitionPayrollRunSchema = z.object({
  targetStatus: payrollRunStatusSchema,
});

export const updatePasswordPolicySchema = z.object({
  rule: payslipPasswordRuleSchema,
  customPrefix: z.string().trim().max(32).optional(),
  customHint: z.string().trim().max(300).optional(),
});

export const submitAccessRequestSchema = z.object({
  moduleCode: z.string().trim().min(2).max(48),
  action: z.string().trim().min(2).max(120),
  reason: z.string().trim().min(5).max(600),
  routeTo: z.enum(['COMPANY_OWNER', 'APP_ADMIN', 'GLOBAL_ADMIN']).optional(),
});

export const inboundSsoEventSchema = z.object({
  operationId: z.string().trim().min(2).max(128),
  tenantSlug: z.string().trim().min(2).max(64),
  employeeCode: z.string().trim().min(2).max(48),
  sourceVersion: z.coerce.number().int().min(1),
  eventType: z.enum([
    'EMPLOYEE_CREATED',
    'EMPLOYEE_UPDATED',
    'EMPLOYEE_TERMINATED',
    'EMPLOYEE_REACTIVATED',
  ]),
  email: z.string().trim().email().max(180),
  firstName: z.string().trim().max(100),
  lastName: z.string().trim().max(100),
});

export const importExcelSchema = z.object({
  fileName: z.string().trim().min(3).max(255),
  contentBase64: z.string().min(4).max(14_000_000),
  vendor: z.enum(['ZKTECO', 'HIKVISION', 'RONALD_JACK', 'GENERIC']).optional(),
  legalEntityId: z.string().uuid().optional(),
});

// ============================================================================
// Phase B: 100% Self-Service Enterprise CRUD & Period Operations Schemas
// ============================================================================

export const vietnamWageRegionSchema = z.enum(['I', 'II', 'III', 'IV']);

export const createLegalEntitySchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(200),
  taxCode: z.string().trim().min(10).max(32),
  address: z.string().trim().max(500).optional(),
  regionCode: vietnamWageRegionSchema.default('I'),
  isDefault: z.boolean().optional(),
});

export const updateLegalEntitySchema = createLegalEntitySchema.partial();

export const createDepartmentSchema = z.object({
  legalEntityId: z.string().uuid(),
  parentId: z.string().uuid().nullable().optional(),
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(160),
  managerEmployeeId: z.string().uuid().nullable().optional(),
});

export const updateDepartmentSchema = z.object({
  parentId: z.string().uuid().nullable().optional(),
  code: z.string().trim().min(2).max(32).optional(),
  name: z.string().trim().min(2).max(160).optional(),
  managerEmployeeId: z.string().uuid().nullable().optional(),
});

export const updateEmployeeSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  jobTitle: z.string().trim().min(2).max(140).optional(),
  departmentId: z.string().uuid().nullable().optional(),
  role: systemRoleSchema.optional(),
  dependentsCount: z.coerce.number().int().min(0).max(20).optional(),
  nationalId: z
    .string()
    .trim()
    .regex(/^\d{9,12}$/, 'CCCD/CMND phải gồm 9–12 chữ số')
    .optional(),
  dateOfBirth: z.string().regex(isoDateRegex, 'Ngày sinh phải có định dạng YYYY-MM-DD').nullable().optional(),
  gender: employeeGenderSchema.nullable().optional(),
  permanentAddress: z.string().trim().max(500).nullable().optional(),
  nationalIdIssueDate: z.string().regex(isoDateRegex, 'Ngày cấp CCCD phải có định dạng YYYY-MM-DD').nullable().optional(),
  nationalIdIssuePlace: z.string().trim().max(200).nullable().optional(),
  phone: z
    .string()
    .trim()
    .regex(/^0\d{9,10}$/, 'Số điện thoại Việt Nam phải gồm 10–11 chữ số bắt đầu bằng 0')
    .optional(),
  bankName: z.enum(['VCB', 'TCB', 'BIDV', 'ACB', 'VPB', 'MB', 'OTHER']).optional(),
  bankAccountNumber: z.string().trim().max(64).optional(),
  bankBranch: z.string().trim().max(120).optional(),
});

export const renewContractSchema = z.object({
  contractNumber: z.string().trim().min(3).max(64).optional(),
  contractType: contractTypeSchema,
  startDate: z.string().regex(isoDateRegex),
  endDate: z.string().regex(isoDateRegex).nullable().optional(),
  baseSalaryVnd: z.coerce.number().int().min(1_000_000).max(2_000_000_000),
  insuranceSalaryVnd: z.coerce.number().int().min(0).max(2_000_000_000).optional(),
  taxableAllowanceVnd: z.coerce.number().int().min(0).max(500_000_000).optional(),
  nonTaxableAllowanceVnd: z.coerce.number().int().min(0).max(500_000_000).optional(),
});

export const createWorkShiftSchema = z.object({
  legalEntityId: z.string().uuid(),
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(120),
  startTime: z.string().regex(hhmmRegex),
  endTime: z.string().regex(hhmmRegex),
  breakMinutes: z.coerce.number().int().min(0).max(240).default(60),
  graceMinutes: z.coerce.number().int().min(0).max(120).default(15),
  standardHours: z.coerce.number().min(1).max(16).default(8),
  isNightShift: z.boolean().default(false),
  isRotating: z.boolean().default(false),
  nightStartTime: z.string().regex(hhmmRegex).default('22:00'),
  nightEndTime: z.string().regex(hhmmRegex).default('06:00'),
  nightPremiumRate: z.coerce.number().min(0).max(1).default(0.3),
});

export const updateWorkShiftSchema = createWorkShiftSchema.omit({ legalEntityId: true }).partial();

export const aggregateAttendancePeriodSchema = z.object({
  legalEntityId: z.string().uuid(),
  period: z.string().regex(/^\d{4}-\d{2}$/),
  standardWorkDays: z.coerce.number().int().min(1).max(31).default(22),
});

export const closeAttendancePeriodSchema = z.object({
  allowPendingOverride: z.boolean().optional(),
});

export const reopenAttendancePeriodSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

export const taxBracketSchema = z.object({
  upToVnd: z.coerce.number().int().positive().nullable(),
  rate: z.coerce.number().min(0).max(1),
});

export const createStatutoryPolicySchema = z.object({
  effectiveFrom: z.string().regex(isoDateRegex),
  baseSalaryCapVnd: z.coerce.number().int().min(1_000_000).max(500_000_000),
  regionalMinWageZone1Vnd: z.coerce.number().int().min(1_000_000).max(50_000_000),
  regionalMinWageZone2Vnd: z.coerce.number().int().min(1_000_000).max(50_000_000),
  regionalMinWageZone3Vnd: z.coerce.number().int().min(1_000_000).max(50_000_000),
  regionalMinWageZone4Vnd: z.coerce.number().int().min(1_000_000).max(50_000_000),
  personalDeductionVnd: z.coerce.number().int().min(0).max(100_000_000),
  dependentDeductionVnd: z.coerce.number().int().min(0).max(50_000_000),
  employeeBhxhRate: z.coerce.number().min(0).max(0.5),
  employeeBhytRate: z.coerce.number().min(0).max(0.5),
  employeeBhtnRate: z.coerce.number().min(0).max(0.5),
  employerBhxhRate: z.coerce.number().min(0).max(0.5),
  employerBhytRate: z.coerce.number().min(0).max(0.5),
  employerBhtnRate: z.coerce.number().min(0).max(0.5),
  employerKpcdRate: z.coerce.number().min(0).max(0.5),
  taxBrackets: z.array(taxBracketSchema).min(1).max(10).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const updateStatutoryPolicySchema = createStatutoryPolicySchema.partial();

export const createPayrollAdjustmentSchema = z.object({
  legalEntityId: z.string().uuid(),
  employeeId: z.string().uuid(),
  periodYear: z.coerce.number().int().min(2020).max(2100),
  periodMonth: z.coerce.number().int().min(1).max(12),
  adjustmentType: z.enum(['BONUS', 'COMMISSION', 'RETRO_PAY', 'ADVANCE_RECOVERY', 'DEDUCTION']),
  direction: z.enum(['ADDITION', 'DEDUCTION']),
  taxTreatment: z.enum(['TAXABLE', 'NON_TAXABLE']).default('TAXABLE'),
  amountVnd: z.coerce.number().int().positive().max(2_000_000_000),
  reason: z.string().trim().min(3).max(500),
});

// ============================================================================
// Wave 1: Dynamic Approval Workflows, Notification Hub, Mobile Geofence & Roster
// ============================================================================

export const approvalStepSchema = z.object({
  approverType: z.enum([
    'LINE_MANAGER',
    'ENTITY_HR_ADMIN',
    'PAYROLL_ADMIN',
    'TENANT_ADMIN',
    'SPECIFIC_EMPLOYEE',
  ]),
  approverEmployeeId: z.string().uuid().optional(),
  label: z.string().trim().max(100).optional(),
});

export const createApprovalWorkflowRuleSchema = z.object({
  legalEntityId: z.string().uuid().nullable().optional(),
  requestType: approvalRequestTypeSchema,
  name: z.string().trim().min(2).max(160),
  priority: z.coerce.number().int().min(0).max(1000).default(10),
  minDaysOrHours: z.coerce.number().min(0).max(1000).nullable().optional(),
  maxDaysOrHours: z.coerce.number().min(0).max(1000).nullable().optional(),
  leaveCategory: leaveCategorySchema.nullable().optional(),
  steps: z.array(approvalStepSchema).min(1).max(5),
  active: z.boolean().default(true),
});

export const updateApprovalWorkflowRuleSchema = createApprovalWorkflowRuleSchema.partial();

export const notificationChannelTypeSchema = z.enum([
  'ZALO_ZNS',
  'TELEGRAM',
  'SLACK',
  'MS_TEAMS',
]);

export const upsertNotificationChannelSchema = z.object({
  enabled: z.boolean(),
  endpointUrl: z.string().trim().url().max(500).nullable().optional(),
  secretToken: z.string().trim().max(500).nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const smtpTestSchema = z.object({
  toEmail: z.string().trim().email().max(180),
});

export const webPushSubscriptionSchema = z.object({
  endpoint: z.string().trim().url().max(1000),
  keys: z.object({
    p256dh: z.string().trim().min(8).max(500),
    auth: z.string().trim().min(8).max(500),
  }),
});

export const createWorkLocationSchema = z.object({
  legalEntityId: z.string().uuid(),
  code: z.string().trim().min(2).max(48),
  name: z.string().trim().min(2).max(160),
  address: z.string().trim().max(300).optional(),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  radiusMeters: z.coerce.number().int().min(10).max(10_000).default(150),
  allowedIps: z.array(z.string().trim().min(3).max(64)).max(50).default([]),
  requireGps: z.boolean().default(true),
  requireOfficeIp: z.boolean().default(false),
  allowOutOfZoneFlagged: z.boolean().default(true),
  active: z.boolean().default(true),
});

export const updateWorkLocationSchema = createWorkLocationSchema
  .omit({ legalEntityId: true })
  .partial();

export const mobileCheckInSchema = z.object({
  mode: z.enum(['IN', 'OUT']).optional(),
  workDate: z.string().regex(isoDateRegex).optional(),
  time: z.string().regex(hhmmRegex).optional(),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  workLocationId: z.string().uuid().nullable().optional(),
  note: z.string().trim().max(300).optional(),
});

export const bulkShiftRosterAssignSchema = z.object({
  legalEntityId: z.string().uuid(),
  employeeIds: z.array(z.string().uuid()).min(1).max(200),
  dates: z.array(z.string().regex(isoDateRegex)).min(1).max(62),
  shiftId: z.string().uuid(),
  workLocationId: z.string().uuid().nullable().optional(),
  note: z.string().trim().max(240).optional(),
});

// ============================================================================
// Wave 2: Lifecycle Templates, OTP e-Sign, Checklists, Safe Formulas & Advances
// ============================================================================

export type DocumentTemplateCategory =
  | 'PROBATION_CONTRACT'
  | 'LABOR_CONTRACT'
  | 'SALARY_ADDENDUM'
  | 'APPOINTMENT_DECISION'
  | 'TERMINATION_DECISION'
  | 'HANDOVER_MINUTES';

export type EContractSignStatus =
  | 'DRAFT'
  | 'PENDING_EMPLOYEE_OTP'
  | 'PENDING_EMPLOYER_OTP'
  | 'SIGNED'
  | 'VOIDED';

export type LifecycleChecklistType = 'ONBOARDING' | 'OFFBOARDING';
export type ChecklistTaskOwnerTeam = 'HR' | 'IT' | 'ADMIN' | 'MANAGER' | 'EMPLOYEE';
export type ChecklistTaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'SKIPPED';
export type SalaryAdvanceStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'RECOVERED';
export type AccountingStandard = 'TT200' | 'TT133';

export const documentTemplateCategorySchema = z.enum([
  'PROBATION_CONTRACT',
  'LABOR_CONTRACT',
  'SALARY_ADDENDUM',
  'APPOINTMENT_DECISION',
  'TERMINATION_DECISION',
  'HANDOVER_MINUTES',
]);

export const createDocumentTemplateSchema = z.object({
  legalEntityId: z.string().uuid().nullable().optional(),
  code: z.string().trim().min(2).max(48),
  name: z.string().trim().min(2).max(160),
  category: documentTemplateCategorySchema,
  bodyTemplate: z.string().trim().min(20).max(30_000),
  active: z.boolean().default(true),
});

export const updateDocumentTemplateSchema = createDocumentTemplateSchema.partial();

export const createEsignEnvelopeSchema = z.object({
  employeeId: z.string().uuid(),
  templateId: z.string().uuid().optional(),
  documentTitle: z.string().trim().min(3).max(200),
  category: documentTemplateCategorySchema,
  effectiveDate: z.string().regex(isoDateRegex).optional(),
  customBody: z.string().trim().max(30_000).optional(),
  employerSignerEmail: z.string().trim().email().optional(),
});

export const verifyEsignOtpSchema = z.object({
  otpCode: z.string().trim().regex(/^\d{6}$/, 'Mã OTP phải gồm đúng 6 chữ số.'),
  signerRole: z.enum(['EMPLOYEE', 'EMPLOYER']).optional(),
});

export const createLifecycleChecklistSchema = z.object({
  employeeId: z.string().uuid(),
  checklistType: z.enum(['ONBOARDING', 'OFFBOARDING']),
  title: z.string().trim().min(3).max(200).optional(),
  targetDate: z.string().regex(isoDateRegex),
});

export const updateChecklistTaskSchema = z.object({
  status: z.enum(['TODO', 'IN_PROGRESS', 'DONE', 'SKIPPED']),
});

export const createPayrollFormulaSchema = z.object({
  legalEntityId: z.string().uuid().nullable().optional(),
  code: z.string().trim().min(2).max(48),
  name: z.string().trim().min(2).max(160),
  direction: z.enum(['ADDITION', 'DEDUCTION']).default('ADDITION'),
  taxTreatment: z.enum(['TAXABLE', 'NON_TAXABLE']).default('TAXABLE'),
  expression: z.string().trim().min(1).max(600),
  description: z.string().trim().max(400).optional(),
  priority: z.coerce.number().int().min(0).max(1000).default(10),
  active: z.boolean().default(true),
});

export const updatePayrollFormulaSchema = createPayrollFormulaSchema.partial();

export const simulatePayrollFormulaSchema = z.object({
  expression: z.string().trim().min(1).max(600),
  variables: z
    .object({
      baseSalary: z.coerce.number().min(0).default(20_000_000),
      standardWorkDays: z.coerce.number().min(1).max(31).default(22),
      workedDays: z.coerce.number().min(0).max(31).default(22),
      paidLeaveDays: z.coerce.number().min(0).max(31).default(0),
      lateMinutes: z.coerce.number().min(0).max(10_000).default(0),
      otWeekdayHours: z.coerce.number().min(0).max(300).default(0),
      otWeekendHours: z.coerce.number().min(0).max(300).default(0),
      otHolidayHours: z.coerce.number().min(0).max(300).default(0),
      otNightHours: z.coerce.number().min(0).max(300).default(0),
      dependentsCount: z.coerce.number().int().min(0).max(20).default(0),
      taxableAllowance: z.coerce.number().min(0).default(0),
      nonTaxableAllowance: z.coerce.number().min(0).default(0),
    })
    .optional(),
});

export const createSalaryAdvanceSchema = z.object({
  requestedAmountVnd: z.coerce.number().int().min(100_000).max(500_000_000),
  reason: z.string().trim().min(3).max(500),
  periodYear: z.coerce.number().int().min(2020).max(2100).optional(),
  periodMonth: z.coerce.number().int().min(1).max(12).optional(),
});

export const decideSalaryAdvanceSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  rejectionReason: z.string().trim().max(500).optional(),
});

// ---------------------------------------------------------------------------
// Wave 3: Performance Reviews (KPI) & 60-Day Probation Reviews
// ---------------------------------------------------------------------------
export type KpiCycleType = 'MONTHLY' | 'QUARTERLY' | 'SEMI_ANNUAL' | 'ANNUAL';
export type KpiCycleStatus = 'DRAFT' | 'OPEN' | 'LOCKED';
export type KpiEvaluationStatus = 'PENDING_SELF' | 'PENDING_MANAGER' | 'CALIBRATED' | 'FINALIZED';
export type KpiGrade = 'S' | 'A' | 'B' | 'C' | 'D';
export type ProbationReviewStatus = 'PENDING_SELF' | 'PENDING_MANAGER' | 'COMPLETED';
export type ProbationRecommendation = 'PASS_TO_OFFICIAL' | 'EXTEND_PROBATION' | 'TERMINATE';

export interface KpiGradeMultipliers {
  S: number;
  A: number;
  B: number;
  C: number;
  D: number;
}

export interface ProbationCriterionScore {
  key: string;
  label: string;
  weightPct: number;
  selfScore?: number | null;
  managerScore?: number | null;
  comment?: string;
}

export const kpiGradeMultipliersSchema = z.object({
  S: z.coerce.number().min(0).max(5).default(1.5),
  A: z.coerce.number().min(0).max(5).default(1.2),
  B: z.coerce.number().min(0).max(5).default(1.0),
  C: z.coerce.number().min(0).max(5).default(0.5),
  D: z.coerce.number().min(0).max(5).default(0),
});

export const createKpiCycleSchema = z.object({
  legalEntityId: z.string().uuid().optional().nullable(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9_-]+$/),
  name: z.string().trim().min(3).max(160),
  cycleType: z.enum(['MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL']).default('QUARTERLY'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payoutPeriodYear: z.coerce.number().int().min(2020).max(2100),
  payoutPeriodMonth: z.coerce.number().int().min(1).max(12),
  defaultBonusBasePct: z.coerce.number().min(0).max(500).default(15),
  gradeMultipliers: kpiGradeMultipliersSchema.optional(),
  autoEnrollActiveEmployees: z.boolean().default(true),
});

export const kpiGoalItemInputSchema = z.object({
  title: z.string().trim().min(2).max(200),
  metricUnit: z.string().trim().max(40).default('%'),
  targetValue: z.string().trim().min(1).max(100),
  actualValue: z.string().trim().max(100).optional(),
  weightPct: z.coerce.number().int().min(1).max(100),
  selfScore: z.coerce.number().min(0).max(100).optional().nullable(),
  managerScore: z.coerce.number().min(0).max(100).optional().nullable(),
  evidenceNote: z.string().trim().max(500).optional(),
});

export const createKpiEvaluationSchema = z.object({
  cycleId: z.string().uuid(),
  employeeId: z.string().uuid(),
  items: z.array(kpiGoalItemInputSchema).min(1).max(15).optional(),
});

export const submitKpiSelfReviewSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().uuid(),
        actualValue: z.string().trim().max(100).optional(),
        selfScore: z.coerce.number().min(0).max(100),
        evidenceNote: z.string().trim().max(500).optional(),
      }),
    )
    .min(1),
  selfComment: z.string().trim().max(1000).optional(),
});

export const submitKpiManagerReviewSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().uuid(),
        actualValue: z.string().trim().max(100).optional(),
        managerScore: z.coerce.number().min(0).max(100),
        evidenceNote: z.string().trim().max(500).optional(),
      }),
    )
    .min(1),
  managerComment: z.string().trim().max(1000).optional(),
  approvedBonusVnd: z.coerce.number().int().min(0).max(2_000_000_000).optional(),
  finalizeNow: z.boolean().default(true),
});

export const syncKpiBonusToPayrollSchema = z.object({
  periodYear: z.coerce.number().int().min(2020).max(2100).optional(),
  periodMonth: z.coerce.number().int().min(1).max(12).optional(),
  overrideAmountVnd: z.coerce.number().int().min(0).max(2_000_000_000).optional(),
});

export const createProbationReviewSchema = z.object({
  employeeId: z.string().uuid(),
  probationStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  probationEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const submitProbationSelfSchema = z.object({
  criteriaScores: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(40),
        selfScore: z.coerce.number().min(1).max(5),
        comment: z.string().trim().max(400).optional(),
      }),
    )
    .min(1),
  selfReflection: z.string().trim().min(3).max(2000),
});

export const decideProbationReviewSchema = z.object({
  criteriaScores: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(40),
        managerScore: z.coerce.number().min(1).max(5),
        comment: z.string().trim().max(400).optional(),
      }),
    )
    .min(1),
  managerFeedback: z.string().trim().min(3).max(2000),
  recommendation: z.enum(['PASS_TO_OFFICIAL', 'EXTEND_PROBATION', 'TERMINATE']),
  proposedContractType: z.enum(['FIXED_TERM_12M', 'FIXED_TERM_36M', 'INDEFINITE']).optional(),
  proposedBaseSalaryVnd: z.coerce.number().int().min(1_000_000).max(2_000_000_000).optional(),
  proposedInsuranceSalaryVnd: z.coerce.number().int().min(1_000_000).max(2_000_000_000).optional(),
  autoRenewContract: z.boolean().default(true),
  autoIssueEsignContract: z.boolean().default(true),
  autoSpawnOffboarding: z.boolean().default(true),
});

// ============================================================================
// Wave 4 (Focused): Automated Identity / Dependent OCR & Encrypted Vault Schemas
// ============================================================================

export const scanIdentityDocumentSchema = z.object({
  documentType: ocrDocumentTypeSchema.default('CCCD'),
  fileName: z.string().trim().min(3).max(255),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  contentBase64: z.string().min(16).max(14_000_000),
  employeeId: z.string().uuid().optional(),
  saveToVault: z.boolean().optional().default(false),
});

export const createEmployeeDependentSchema = z.object({
  fullName: z.string().trim().min(2).max(180),
  dateOfBirth: z.string().regex(isoDateRegex).nullable().optional(),
  gender: employeeGenderSchema.nullable().optional(),
  relationship: dependentRelationshipSchema.default('CHILD'),
  nationalId: z.string().trim().max(32).nullable().optional(),
  birthCertificateNo: z.string().trim().max(64).nullable().optional(),
  taxCode: z.string().trim().max(32).nullable().optional(),
  deductionStartMonth: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional(),
  deductionEndMonth: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  // Optional scanned document image to encrypt & store directly into Vault in the same flow
  documentFileName: z.string().trim().min(3).max(255).optional(),
  documentMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']).optional(),
  documentContentBase64: z.string().min(16).max(14_000_000).optional(),
});
