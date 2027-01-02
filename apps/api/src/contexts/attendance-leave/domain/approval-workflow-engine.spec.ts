import { describe, expect, it } from 'vitest';
import type { RequestContextActor } from '@qhrm/shared';
import {
  advanceApprovalWorkflow,
  evaluateApprovalWorkflow,
  type WorkflowRuleDefinition,
} from './approval-workflow-engine';

const baseActor = (overrides: Partial<RequestContextActor> = {}): RequestContextActor => ({
  userId: 'u-1',
  email: 'manager@qtsgroup.vn',
  displayName: 'Trưởng phòng A',
  role: 'LINE_MANAGER',
  enterpriseId: 'ent-1',
  enterpriseSlug: 'qts',
  legalEntityId: 'le-1',
  allowedLegalEntityIds: ['le-1'],
  allowedDepartmentIds: ['dept-1'],
  departmentId: 'dept-1',
  employeeId: 'emp-mgr',
  ...overrides,
});

describe('Dynamic Multi-Level Approval Workflow Engine (Wave 1)', () => {
  const customRules: WorkflowRuleDefinition[] = [
    {
      id: 'rule-short-leave',
      legalEntityId: null,
      requestType: 'LEAVE',
      name: 'Nghỉ phép ngắn ngày (<= 2 ngày)',
      priority: 10,
      minDaysOrHours: 0.5,
      maxDaysOrHours: 2,
      leaveCategory: null,
      steps: [{ approverType: 'LINE_MANAGER', label: 'Trưởng phòng' }],
      active: true,
    },
    {
      id: 'rule-long-leave-ceo',
      legalEntityId: 'le-1',
      requestType: 'LEAVE',
      name: 'Nghỉ phép dài (> 3 ngày) cần 3 cấp',
      priority: 50,
      minDaysOrHours: 3.5,
      maxDaysOrHours: null,
      leaveCategory: null,
      steps: [
        { approverType: 'LINE_MANAGER', label: 'Trưởng phòng' },
        { approverType: 'ENTITY_HR_ADMIN', label: 'Nhân sự' },
        { approverType: 'TENANT_ADMIN', label: 'Giám đốc' },
      ],
      active: true,
    },
  ];

  it('matches high-priority entity rule for 5-day leave into a 3-step chain', () => {
    const res = evaluateApprovalWorkflow(customRules, {
      legalEntityId: 'le-1',
      requestType: 'LEAVE',
      leaveCategory: 'ANNUAL_PAID',
      daysOrHours: 5,
      availableAnnualLeaveDays: 12,
    });

    expect(res.valid).toBe(true);
    if (!res.valid) return;
    expect(res.matchedRuleId).toBe('rule-long-leave-ceo');
    expect(res.steps.map((s) => s.approverType)).toEqual([
      'LINE_MANAGER',
      'ENTITY_HR_ADMIN',
      'TENANT_ADMIN',
    ]);
    expect(res.initialStatus).toBe('PENDING_MANAGER');
  });

  it('blocks annual leave exceeding remaining balance even when custom rule exists', () => {
    const res = evaluateApprovalWorkflow(customRules, {
      legalEntityId: 'le-1',
      requestType: 'LEAVE',
      leaveCategory: 'ANNUAL_PAID',
      daysOrHours: 8,
      availableAnnualLeaveDays: 3,
    });

    expect(res.valid).toBe(false);
  });

  it('advances cleanly through 3 levels (LINE_MANAGER -> ENTITY_HR_ADMIN -> TENANT_ADMIN) and records full decision history', () => {
    const steps = customRules[1].steps;
    const step1 = advanceApprovalWorkflow({
      steps,
      currentStepIndex: 0,
      existingHistory: [],
      decision: 'APPROVE',
      comment: 'OK sắp xếp bàn giao',
      actor: baseActor({ role: 'LINE_MANAGER' }),
      targetLegalEntityId: 'le-1',
      targetDepartmentId: 'dept-1',
      now: new Date('2027-01-02T09:00:00Z'),
    });

    expect(step1.allowed).toBe(true);
    if (!step1.allowed) return;
    expect(step1.nextStatus).toBe('PENDING_HR');
    expect(step1.nextStepIndex).toBe(1);
    expect(step1.history).toHaveLength(1);

    // Line manager cannot self-approve HR step
    const unauthorizedStep2 = advanceApprovalWorkflow({
      steps,
      currentStepIndex: step1.nextStepIndex,
      existingHistory: step1.history,
      decision: 'APPROVE',
      actor: baseActor({ role: 'LINE_MANAGER' }),
      targetLegalEntityId: 'le-1',
      targetDepartmentId: 'dept-1',
    });
    expect(unauthorizedStep2.allowed).toBe(false);

    // HR approves step 2 -> moves to PENDING_ADMIN
    const step2 = advanceApprovalWorkflow({
      steps,
      currentStepIndex: step1.nextStepIndex,
      existingHistory: step1.history,
      decision: 'APPROVE',
      actor: baseActor({ role: 'ENTITY_HR_ADMIN', email: 'hr@qtsgroup.vn', displayName: 'HR' }),
      targetLegalEntityId: 'le-1',
      targetDepartmentId: 'dept-1',
    });
    expect(step2.allowed).toBe(true);
    if (!step2.allowed) return;
    expect(step2.nextStatus).toBe('PENDING_ADMIN');
    expect(step2.nextStepIndex).toBe(2);

    // Company Owner approves final step 3 -> APPROVED
    const step3 = advanceApprovalWorkflow({
      steps,
      currentStepIndex: step2.nextStepIndex,
      existingHistory: step2.history,
      decision: 'APPROVE',
      actor: baseActor({ role: 'TENANT_ADMIN', email: 'ceo@qtsgroup.vn', displayName: 'CEO', isCompanyOwner: true }),
      targetLegalEntityId: 'le-1',
      targetDepartmentId: 'dept-1',
    });
    expect(step3.allowed).toBe(true);
    if (!step3.allowed) return;
    expect(step3.nextStatus).toBe('APPROVED');
    expect(step3.history).toHaveLength(3);
  });

  it('allows delegated employee to approve LINE_MANAGER step for delegated department', () => {
    const delegateActor = baseActor({
      role: 'EMPLOYEE',
      email: 'deputy@qtsgroup.vn',
      departmentId: 'dept-other',
      allowedDepartmentIds: [],
      delegatedDepartmentIds: ['dept-1'],
    });
    const res = advanceApprovalWorkflow({
      steps: [{ approverType: 'LINE_MANAGER', label: 'Trưởng phòng' }],
      currentStepIndex: 0,
      existingHistory: [],
      decision: 'APPROVE',
      actor: delegateActor,
      targetLegalEntityId: 'le-1',
      targetDepartmentId: 'dept-1',
    });
    expect(res.allowed).toBe(true);
    if (res.allowed) {
      expect(res.nextStatus).toBe('APPROVED');
    }
  });
});
