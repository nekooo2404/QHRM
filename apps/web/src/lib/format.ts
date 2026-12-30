export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatShortVnd(amount: number): string {
  if (Math.abs(amount) >= 1_000_000_000) {
    return `${(amount / 1_000_000_000).toFixed(2)} tỷ`;
  }
  if (Math.abs(amount) >= 1_000_000) {
    return `${(amount / 1_000_000).toFixed(1)} tr`;
  }
  return formatVnd(amount);
}

export const ROLE_LABELS: Record<string, string> = {
  PLATFORM_ADMIN: 'Global Admin',
  TENANT_ADMIN: 'Company Owner (Tập đoàn)',
  ENTITY_HR_ADMIN: 'HR Admin (Pháp nhân)',
  PAYROLL_ADMIN: 'Payroll Admin',
  LINE_MANAGER: 'Quản lý trực tiếp',
  EMPLOYEE: 'Nhân viên (ESS)',
};

export const CONTRACT_LABELS: Record<string, string> = {
  PROBATION: 'Thử việc',
  FIXED_TERM_12M: 'HĐ xác định 12 tháng',
  FIXED_TERM_36M: 'HĐ xác định 36 tháng',
  INDEFINITE: 'HĐ không xác định thời hạn',
};

export const PAYROLL_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Nháp',
  CALCULATED: 'Đã tính toán',
  REVIEWED: 'Đã kiểm soát',
  APPROVED: 'Đã phê duyệt',
  LOCKED: 'Đã chốt bất biến',
};
