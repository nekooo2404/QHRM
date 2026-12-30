import type {
  EntitlementSnapshot,
  GuidedAccessRequestError,
  HrmModuleCode,
  SystemRole,
} from '@qhrm/shared';

export interface EntitlementCheckInput {
  snapshot: EntitlementSnapshot;
  requiredModule: HrmModuleCode;
  action: string;
  isMutation: boolean;
  consumesSeat?: boolean;
  actorRole: SystemRole;
  now: Date;
}

export interface EntitlementCheckDecision {
  allowed: boolean;
  effectiveState: 'ACTIVE' | 'GRACE_PERIOD' | 'READ_ONLY' | 'SUSPENDED';
  guidedError?: GuidedAccessRequestError;
}

export function evaluateEntitlementCeiling(input: EntitlementCheckInput): EntitlementCheckDecision {
  const { snapshot, requiredModule, action, isMutation, consumesSeat, actorRole, now } = input;

  const expiresAt = new Date(snapshot.expiresAt);
  const graceEndsAt = new Date(snapshot.graceEndsAt);

  let effectiveState = snapshot.subscriptionState;
  if (effectiveState !== 'SUSPENDED') {
    if (now > graceEndsAt) {
      effectiveState = 'READ_ONLY';
    } else if (now > expiresAt) {
      effectiveState = 'GRACE_PERIOD';
    }
  }

  const routeTo = actorRole === 'TENANT_ADMIN' ? 'GLOBAL_ADMIN' : 'COMPANY_OWNER';

  if (effectiveState === 'SUSPENDED') {
    return {
      allowed: false,
      effectiveState,
      guidedError: {
        code: 'SUBSCRIPTION_READ_ONLY',
        message: 'Gói dịch vụ của Enterprise đang tạm ngưng. Vui lòng gửi yêu cầu kích hoạt lại.',
        moduleCode: requiredModule,
        action,
        routeTo: 'GLOBAL_ADMIN',
      },
    };
  }

  if (effectiveState === 'READ_ONLY' && isMutation) {
    return {
      allowed: false,
      effectiveState,
      guidedError: {
        code: 'SUBSCRIPTION_READ_ONLY',
        message: 'Enterprise đã quá hạn Grace Period và chuyển sang chế độ Chỉ Đọc (Read-Only).',
        moduleCode: requiredModule,
        action,
        routeTo: 'GLOBAL_ADMIN',
      },
    };
  }

  if (!snapshot.allowedModules.includes(requiredModule)) {
    return {
      allowed: false,
      effectiveState,
      guidedError: {
        code: 'ENTITLEMENT_REQUIRED',
        message: `Phân hệ ${requiredModule} chưa nằm trong Entitlement Ceiling hiện tại của Enterprise.`,
        moduleCode: requiredModule,
        action,
        routeTo,
      },
    };
  }

  if (consumesSeat && snapshot.activeSeats >= snapshot.seatLimit) {
    return {
      allowed: false,
      effectiveState,
      guidedError: {
        code: 'ENTITLEMENT_REQUIRED',
        message: `Đã đạt giới hạn nhân sự (${snapshot.activeSeats}/${snapshot.seatLimit} seats). Vui lòng yêu cầu mở rộng hạn mức.`,
        moduleCode: requiredModule,
        action,
        routeTo: 'GLOBAL_ADMIN',
      },
    };
  }

  return { allowed: true, effectiveState };
}
