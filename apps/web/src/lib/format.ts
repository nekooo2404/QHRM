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

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getGreetingByTime(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Chào buổi sáng';
  if (hour < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

export const ROLE_LABELS: Record<string, string> = {
  PLATFORM_ADMIN: 'Quản trị hệ thống',
  TENANT_ADMIN: 'Quản trị Tập đoàn',
  ENTITY_HR_ADMIN: 'Quản lý Nhân sự',
  PAYROLL_ADMIN: 'Chuyên viên Tiền lương',
  LINE_MANAGER: 'Quản lý trực tiếp',
  EMPLOYEE: 'Nhân viên',
};

export const EMPLOYEE_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Đang làm việc',
  TERMINATED: 'Đã nghỉ việc',
  ON_LEAVE: 'Đang nghỉ dài hạn',
};

export const CONTRACT_LABELS: Record<string, string> = {
  PROBATION: 'Thử việc',
  FIXED_TERM_12M: 'Hợp đồng 12 tháng',
  FIXED_TERM_36M: 'Hợp đồng 36 tháng',
  INDEFINITE: 'Không xác định thời hạn',
};

export const CONTRACT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Đang hiệu lực',
  RENEWED: 'Đã tái ký',
  EXPIRED: 'Đã hết hạn',
  TERMINATED: 'Đã chấm dứt',
};

export const PAYROLL_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Bản nháp',
  CALCULATED: 'Đã tính lương',
  REVIEWED: 'Đã kiểm tra',
  APPROVED: 'Đã phê duyệt',
  LOCKED: 'Đã chốt',
};
