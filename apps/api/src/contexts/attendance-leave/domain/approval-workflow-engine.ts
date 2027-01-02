import type {
  ApprovalDecisionEntry,
  ApprovalRequestType,
  ApprovalStatus,
  ApprovalStepApproverType,
  ApprovalWorkflowStep,
  LeaveCategory,
  RequestContextActor,
} from '@qhrm/shared';
import { resolveApprovalChain } from './attendance-and-leave';

export interface WorkflowRuleDefinition {
  id: string;
  legalEntityId: string | null;
  requestType: ApprovalRequestType;
  name: string;
  priority: number;
  minDaysOrHours: number | null;
  maxDaysOrHours: number | null;
  leaveCategory: LeaveCategory | null;
  steps: ApprovalWorkflowStep[];
  active: boolean;
}

export interface EvaluateWorkflowInput {
  legalEntityId: string;
  requestType: ApprovalRequestType;
  leaveCategory?: LeaveCategory;
  daysOrHours: number;
  availableAnnualLeaveDays: number;
}

export type WorkflowResolution =
  | {
      valid: true;
      matchedRuleId: string | null;
      matchedRuleName: string;
      steps: ApprovalWorkflowStep[];
      initialStatus: ApprovalStatus;
    }
  | { valid: false; reason: string };

export function normalizeWorkflowSteps(
  rawSteps: Array<string | { approverType: string; approverEmployeeId?: string; label?: string }>,
): ApprovalWorkflowStep[] {
  return rawSteps
    .map((step): ApprovalWorkflowStep | null => {
      if (typeof step === 'string') {
        const type = step as ApprovalStepApproverType;
        return { approverType: type, label: defaultStepLabel(type) };
      }
      if (step && typeof step.approverType === 'string') {
        const type = step.approverType as ApprovalStepApproverType;
        return {
          approverType: type,
          approverEmployeeId: step.approverEmployeeId,
          label: step.label?.trim() || defaultStepLabel(type),
        };
      }
      return null;
    })
    .filter((s): s is ApprovalWorkflowStep => s !== null);
}

export function defaultStepLabel(approverType: ApprovalStepApproverType): string {
  switch (approverType) {
    case 'LINE_MANAGER':
      return 'Quản lý trực tiếp';
    case 'ENTITY_HR_ADMIN':
      return 'Nhân sự Pháp nhân';
    case 'PAYROLL_ADMIN':
      return 'Kế toán tiền lương';
    case 'TENANT_ADMIN':
      return 'Giám đốc / Chủ doanh nghiệp';
    case 'SPECIFIC_EMPLOYEE':
      return 'Người duyệt chỉ định';
  }
}

export function statusForPendingStep(step: ApprovalWorkflowStep): ApprovalStatus {
  if (step.approverType === 'LINE_MANAGER') return 'PENDING_MANAGER';
  if (step.approverType === 'ENTITY_HR_ADMIN') return 'PENDING_HR';
  return 'PENDING_ADMIN';
}

/**
 * Pure dynamic multi-level approval workflow resolver:
 * 1. Validates positive quantity & annual leave balance.
 * 2. Matches active tenant rules by requestType, optional legalEntityId, optional leaveCategory,
 *    and numeric range `[minDaysOrHours, maxDaysOrHours]`.
 * 3. Selects highest priority (tie-break: entity-specific rule beats enterprise-wide rule).
 * 4. Falls back seamlessly to standard QHRM Vietnam HR approval chain if no custom rule matches.
 */
export function evaluateApprovalWorkflow(
  rules: WorkflowRuleDefinition[],
  input: EvaluateWorkflowInput,
): WorkflowResolution {
  const baseline = resolveApprovalChain({
    requestType: input.requestType,
    leaveCategory: input.leaveCategory,
    daysOrHours: input.daysOrHours,
    availableAnnualLeaveDays: input.availableAnnualLeaveDays,
  });

  if (!baseline.valid) {
    return baseline;
  }

  const matching = rules
    .filter((rule) => {
      if (!rule.active || rule.steps.length === 0) return false;
      if (rule.requestType !== input.requestType) return false;
      if (rule.legalEntityId && rule.legalEntityId !== input.legalEntityId) return false;
      if (rule.leaveCategory && rule.leaveCategory !== input.leaveCategory) return false;
      if (rule.minDaysOrHours !== null && input.daysOrHours < rule.minDaysOrHours) return false;
      if (rule.maxDaysOrHours !== null && input.daysOrHours > rule.maxDaysOrHours) return false;
      return true;
    })
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      const aSpecific = a.legalEntityId ? 1 : 0;
      const bSpecific = b.legalEntityId ? 1 : 0;
      return bSpecific - aSpecific;
    });

  if (matching.length > 0) {
    const winner = matching[0];
    const steps = normalizeWorkflowSteps(winner.steps);
    return {
      valid: true,
      matchedRuleId: winner.id,
      matchedRuleName: winner.name,
      steps,
      initialStatus: statusForPendingStep(steps[0]),
    };
  }

  const fallbackSteps = normalizeWorkflowSteps(baseline.steps);
  return {
    valid: true,
    matchedRuleId: null,
    matchedRuleName: 'Quy trình mặc định QHRM',
    steps: fallbackSteps,
    initialStatus: statusForPendingStep(fallbackSteps[0]),
  };
}

export function canActorApproveWorkflowStep(params: {
  actor: RequestContextActor;
  step: ApprovalWorkflowStep;
  targetLegalEntityId: string;
  targetDepartmentId: string | null;
}): boolean {
  const { actor, step, targetLegalEntityId, targetDepartmentId } = params;

  // Company Owner / Enterprise Admin / Platform Admin can always unblock any approval step
  if (actor.role === 'TENANT_ADMIN' || actor.role === 'PLATFORM_ADMIN' || actor.isCompanyOwner) {
    return true;
  }

  switch (step.approverType) {
    case 'SPECIFIC_EMPLOYEE':
      return Boolean(step.approverEmployeeId && actor.employeeId === step.approverEmployeeId);
    case 'TENANT_ADMIN':
      return false;
    case 'PAYROLL_ADMIN':
      return (
        actor.role === 'PAYROLL_ADMIN' &&
        (actor.allowedLegalEntityIds.length === 0 ||
          actor.allowedLegalEntityIds.includes(targetLegalEntityId))
      );
    case 'ENTITY_HR_ADMIN':
      return (
        actor.role === 'ENTITY_HR_ADMIN' &&
        (actor.allowedLegalEntityIds.length === 0 ||
          actor.allowedLegalEntityIds.includes(targetLegalEntityId))
      );
    case 'LINE_MANAGER': {
      if (actor.role === 'ENTITY_HR_ADMIN') {
        return (
          actor.allowedLegalEntityIds.length === 0 ||
          actor.allowedLegalEntityIds.includes(targetLegalEntityId)
        );
      }
      if (actor.role === 'LINE_MANAGER') {
        if (!targetDepartmentId) return true;
        const allowed = new Set<string>([
          ...(actor.allowedDepartmentIds ?? []),
          ...(actor.delegatedDepartmentIds ?? []),
          ...(actor.departmentId ? [actor.departmentId] : []),
        ]);
        return allowed.size === 0 || allowed.has(targetDepartmentId);
      }
      // Delegated employee acting as temporary approver for targetDepartmentId
      if (targetDepartmentId && (actor.delegatedDepartmentIds ?? []).includes(targetDepartmentId)) {
        return true;
      }
      return false;
    }
  }
}

export function advanceApprovalWorkflow(params: {
  steps: ApprovalWorkflowStep[];
  currentStepIndex: number;
  existingHistory: ApprovalDecisionEntry[];
  decision: 'APPROVE' | 'REJECT';
  comment?: string;
  actor: RequestContextActor;
  targetLegalEntityId: string;
  targetDepartmentId: string | null;
  now?: Date;
}):
  | {
      allowed: true;
      nextStatus: ApprovalStatus;
      nextStepIndex: number;
      nextStep: ApprovalWorkflowStep | null;
      history: ApprovalDecisionEntry[];
    }
  | { allowed: false; reason: string } {
  const { steps, currentStepIndex, existingHistory, decision, comment, actor } = params;
  const currentStep = steps[currentStepIndex];
  if (!currentStep) {
    return { allowed: false, reason: 'Đơn này đã hoàn tất toàn bộ bước phê duyệt.' };
  }

  const authorized = canActorApproveWorkflowStep({
    actor,
    step: currentStep,
    targetLegalEntityId: params.targetLegalEntityId,
    targetDepartmentId: params.targetDepartmentId,
  });

  if (!authorized) {
    return {
      allowed: false,
      reason: `Bước hiện tại yêu cầu phê duyệt từ "${currentStep.label ?? defaultStepLabel(currentStep.approverType)}".`,
    };
  }

  const entry: ApprovalDecisionEntry = {
    stepIndex: currentStepIndex,
    approverType: currentStep.approverType,
    decidedByEmail: actor.email,
    decidedByName: actor.displayName,
    decision,
    comment: comment?.trim() || undefined,
    decidedAt: (params.now ?? new Date()).toISOString(),
  };

  const history = [...existingHistory, entry];

  if (decision === 'REJECT') {
    return {
      allowed: true,
      nextStatus: 'REJECTED',
      nextStepIndex: currentStepIndex,
      nextStep: null,
      history,
    };
  }

  const nextIndex = currentStepIndex + 1;
  const nextStep = steps[nextIndex] ?? null;
  if (!nextStep) {
    return {
      allowed: true,
      nextStatus: 'APPROVED',
      nextStepIndex: currentStepIndex,
      nextStep: null,
      history,
    };
  }

  return {
    allowed: true,
    nextStatus: statusForPendingStep(nextStep),
    nextStepIndex: nextIndex,
    nextStep,
    history,
  };
}
