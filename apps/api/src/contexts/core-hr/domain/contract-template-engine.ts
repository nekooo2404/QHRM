import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type {
  ChecklistTaskOwnerTeam,
  DocumentTemplateCategory,
  LifecycleChecklistType,
} from '@qhrm/shared';

/**
 * Hexagonal Architecture Adapter Seam (ADR-0006 Q10):
 * Built-in `INTERNAL_OTP` runs out-of-the-box with zero third-party fees.
 * External CA providers (VNPT eContract / Viettel vContract / FPT.eContract) implement this exact port.
 */
export interface EContractProviderPort {
  readonly providerCode: 'INTERNAL_OTP' | 'VNPT' | 'VIETTEL' | 'FPT';
  sealSignedDocument(params: {
    envelopeId: string;
    pdfBuffer: Buffer;
    employeeEmail: string;
    employerEmail: string;
  }): Promise<{ sha256Hash: string; externalReferenceId?: string }>;
}

export interface ContractTemplateVariables {
  employeeCode: string;
  employeeName: string;
  employeeEmail: string;
  nationalId: string;
  phone: string;
  jobTitle: string;
  departmentName: string;
  legalEntityName: string;
  legalEntityTaxCode: string;
  legalEntityAddress: string;
  baseSalaryVnd: number;
  taxableAllowanceVnd: number;
  nonTaxableAllowanceVnd: number;
  contractType: string;
  hireDate: string;
  effectiveDate: string;
}

const CONTRACT_TYPE_VI: Record<string, string> = {
  PROBATION: 'Hợp đồng thử việc (60 ngày)',
  FIXED_TERM_12M: 'Hợp đồng lao động xác định thời hạn 12 tháng',
  FIXED_TERM_36M: 'Hợp đồng lao động xác định thời hạn 36 tháng',
  INDEFINITE: 'Hợp đồng lao động không xác định thời hạn',
};

export function renderDocumentTemplate(
  templateBody: string,
  vars: ContractTemplateVariables,
): string {
  const fmtVnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} VNĐ`;
  const tokens: Record<string, string> = {
    employeeCode: vars.employeeCode,
    employeeName: vars.employeeName,
    employeeEmail: vars.employeeEmail,
    nationalId: vars.nationalId,
    phone: vars.phone,
    jobTitle: vars.jobTitle,
    departmentName: vars.departmentName,
    legalEntityName: vars.legalEntityName,
    legalEntityTaxCode: vars.legalEntityTaxCode,
    legalEntityAddress: vars.legalEntityAddress,
    baseSalaryVnd: String(Math.round(vars.baseSalaryVnd)),
    baseSalaryFormatted: fmtVnd(vars.baseSalaryVnd),
    taxableAllowanceFormatted: fmtVnd(vars.taxableAllowanceVnd),
    nonTaxableAllowanceFormatted: fmtVnd(vars.nonTaxableAllowanceVnd),
    contractType: CONTRACT_TYPE_VI[vars.contractType] ?? vars.contractType,
    hireDate: vars.hireDate,
    effectiveDate: vars.effectiveDate,
  };

  return templateBody.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) =>
    Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : `{{${key}}}`,
  );
}

export function computeDocumentSha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

export function generateSixDigitOtp(): string {
  return String(randomInt(100_000, 1_000_000));
}

function getOtpPepper(): string {
  return (
    process.env.SESSION_SECRET?.trim() ||
    process.env.SSO_HMAC_SECRET?.trim() ||
    'qhrm-local-dev-otp-pepper'
  );
}

export function hashOtpCode(envelopeId: string, otpCode: string): string {
  return createHmac('sha256', getOtpPepper())
    .update(`${envelopeId}:${otpCode.trim()}`)
    .digest('hex');
}

export function verifyOtpCodeHash(
  envelopeId: string,
  candidateOtp: string,
  storedHash: string | null | undefined,
): boolean {
  if (!storedHash) return false;
  const candidateHash = hashOtpCode(envelopeId, candidateOtp);
  const a = Buffer.from(candidateHash, 'utf8');
  const b = Buffer.from(storedHash, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function getDefaultVietnameseDocumentTemplates(): Array<{
  code: string;
  name: string;
  category: DocumentTemplateCategory;
  bodyTemplate: string;
}> {
  return [
    {
      code: 'HD-THUVIEC-VN',
      name: 'Hợp đồng thử việc chuẩn Bộ luật Lao động 2019',
      category: 'PROBATION_CONTRACT',
      bodyTemplate: [
        'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
        'Độc lập - Tự do - Hạnh phúc',
        '',
        'HỢP ĐỒNG THỬ VIỆC',
        'Ngày hiệu lực: {{effectiveDate}}',
        '',
        'BÊN A (NGƯỜI SỬ DỤNG LAO ĐỘNG): {{legalEntityName}}',
        'Mã số thuế: {{legalEntityTaxCode}}',
        'Địa chỉ: {{legalEntityAddress}}',
        '',
        'BÊN B (NGƯỜI LAO ĐỘNG): {{employeeName}} (Mã NV: {{employeeCode}})',
        'Số CCCD: {{nationalId}} · Số điện thoại: {{phone}} · Email: {{employeeEmail}}',
        '',
        'ĐIỀU 1: CÔNG VIỆC VÀ ĐỊA ĐIỂM LÀM VIỆC',
        '- Chức danh chuyên môn: {{jobTitle}} — Phòng ban: {{departmentName}}.',
        '- Loại hợp đồng: {{contractType}}.',
        '',
        'ĐIỀU 2: MỨC LƯƠNG VÀ PHỤ CẤP',
        '- Lương cơ bản: {{baseSalaryFormatted}}/tháng (Hưởng 85% trong thời gian thử việc theo BLLĐ 2019).',
        '- Phụ cấp chịu thuế: {{taxableAllowanceFormatted}} · Phụ cấp miễn thuế: {{nonTaxableAllowanceFormatted}}.',
        '',
        'ĐIỀU 3: HIỆU LỰC KÝ ĐIỆN TỬ',
        'Hai bên xác nhận đồng ý toàn bộ điều khoản bằng chữ ký điện tử xác thực OTP trên hệ thống QHRM.',
      ].join('\n'),
    },
    {
      code: 'HDLD-CHINHTHUC-VN',
      name: 'Hợp đồng lao động chính thức chuẩn VN',
      category: 'LABOR_CONTRACT',
      bodyTemplate: [
        'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
        'Độc lập - Tự do - Hạnh phúc',
        '',
        'HỢP ĐỒNG LAO ĐỘNG',
        'Ngày hiệu lực: {{effectiveDate}}',
        '',
        'BÊN A (CÔNG TY): {{legalEntityName}} (MST: {{legalEntityTaxCode}})',
        'Địa chỉ: {{legalEntityAddress}}',
        '',
        'BÊN B (NGƯỜI LAO ĐỘNG): {{employeeName}} — Mã nhân viên: {{employeeCode}}',
        'CCCD: {{nationalId}} · SĐT: {{phone}} · Email: {{employeeEmail}}',
        '',
        'ĐIỀU 1: LOẠI HỢP ĐỒNG & CHỨC DANH',
        '- Loại hợp đồng: {{contractType}} · Ngày vào làm: {{hireDate}}.',
        '- Vị trí công việc: {{jobTitle}} thuộc {{departmentName}}.',
        '',
        'ĐIỀU 2: TIỀN LƯƠNG, BHXH VÀ PHÚC LỢI',
        '- Mức lương chính: {{baseSalaryFormatted}}/tháng.',
        '- Phụ cấp chịu thuế: {{taxableAllowanceFormatted}} · Phụ cấp miễn thuế: {{nonTaxableAllowanceFormatted}}.',
        '- Công ty đóng đầy đủ BHXH, BHYT, BHTN theo quy định pháp luật Việt Nam hiện hành.',
        '',
        'ĐIỀU 3: CAM KẾT BẢO MẬT & KÝ ĐIỆN TỬ',
        'Văn bản này được niêm phong SHA-256 và lưu trữ mã hóa AES-256-GCM trong Kho hồ sơ QHRM.',
      ].join('\n'),
    },
    {
      code: 'PL-DIEUCHINH-LUONG',
      name: 'Phụ lục điều chỉnh mức lương & chức danh',
      category: 'SALARY_ADDENDUM',
      bodyTemplate: [
        'PHỤ LỤC HỢP ĐỒNG LAO ĐỘNG — ĐIỀU CHỈNH THU NHẬP',
        'Ngày hiệu lực: {{effectiveDate}}',
        '',
        'Đơn vị: {{legalEntityName}} (MST: {{legalEntityTaxCode}})',
        'Nhân sự: {{employeeName}} ({{employeeCode}}) · CCCD: {{nationalId}}',
        'Chức danh mới: {{jobTitle}} — Phòng ban: {{departmentName}}',
        '',
        'NỘI DUNG ĐIỀU CHỈNH:',
        '- Mức lương cơ bản mới: {{baseSalaryFormatted}}/tháng.',
        '- Phụ cấp chịu thuế: {{taxableAllowanceFormatted}} · Phụ cấp miễn thuế: {{nonTaxableAllowanceFormatted}}.',
        '',
        'Phụ lục này là bộ phận không tách rời của Hợp đồng lao động hiện hành và có hiệu lực kể từ ngày {{effectiveDate}}.',
      ].join('\n'),
    },
  ];
}

export function getDefaultChecklistTasks(
  type: LifecycleChecklistType,
  targetDate: string,
): Array<{ ownerTeam: ChecklistTaskOwnerTeam; title: string; description: string; dueDate: string }> {
  if (type === 'ONBOARDING') {
    return [
      {
        ownerTeam: 'HR',
        title: 'Thu hồ sơ CCCD, bằng cấp & tạo hợp đồng điện tử OTP',
        description: 'Kiểm tra đủ giấy tờ pháp lý, MST cá nhân, số sổ BHXH và gửi HĐ thử việc/HĐLĐ ký OTP.',
        dueDate: targetDate,
      },
      {
        ownerTeam: 'IT',
        title: 'Cấp tài khoản QTS SSO, email công ty & bàn giao thiết bị',
        description: 'Kiểm tra đồng bộ tài khoản SSO, cấp laptop/máy tính và quyền truy cập phần mềm.',
        dueDate: targetDate,
      },
      {
        ownerTeam: 'ADMIN',
        title: 'Chuẩn bị chỗ ngồi, thẻ nhân viên & văn phòng phẩm',
        description: 'Bố trí vị trí làm việc, đăng ký vân tay/địa điểm chấm công chi nhánh.',
        dueDate: targetDate,
      },
      {
        ownerTeam: 'MANAGER',
        title: 'Định hướng công việc tuần đầu & giao mục tiêu thử việc 60 ngày',
        description: 'Giới thiệu đội nhóm, quy trình làm việc và lịch đánh giá kết quả thử việc.',
        dueDate: targetDate,
      },
    ];
  }

  return [
    {
      ownerTeam: 'MANAGER',
      title: 'Nghiệm thu bàn giao công việc, tài liệu & khách hàng',
      description: 'Xác nhận nhân sự đã bàn giao toàn bộ đầu việc đang phụ trách trước ngày nghỉ.',
      dueDate: targetDate,
    },
    {
      ownerTeam: 'IT',
      title: 'Thu hồi thiết bị & khóa tài khoản truy cập hệ thống (SSO)',
      description: 'Thu hồi laptop/thẻ từ và xác nhận QHRM tự động đẩy lệnh khóa tài khoản sang QTS SSO.',
      dueDate: targetDate,
    },
    {
      ownerTeam: 'ADMIN',
      title: 'Thu hồi thẻ nhân viên, đồng phục & tài sản hành chính',
      description: 'Ký biên bản xác nhận hoàn trả tài sản công ty.',
      dueDate: targetDate,
    },
    {
      ownerTeam: 'HR',
      title: 'Chốt sổ BHXH, thanh toán lương/phép tồn & xuất quyết định thôi việc',
      description: 'Hoàn tất thanh toán công nợ/tạm ứng lương, chốt sổ BHXH và lưu hồ sơ nghỉ việc vào Vault.',
      dueDate: targetDate,
    },
  ];
}

export interface LifecycleAlertItem {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  legalEntityName: string;
  alertType: 'CONTRACT_EXPIRING' | 'PROBATION_ENDING' | 'MISSING_BANK_ACCOUNT' | 'MISSING_NATIONAL_ID';
  severity: 'HIGH' | 'MEDIUM';
  daysRemaining: number | null;
  detail: string;
}

export function detectLifecycleAlerts(params: {
  todayIso: string;
  employees: Array<{
    id: string;
    employeeCode: string;
    fullName: string;
    status: string;
    legalEntityName: string;
    nationalId: string;
    bankAccountNumber: string | null;
    contractType: string;
    contractEndDate: string | null;
  }>;
}): LifecycleAlertItem[] {
  const todayMs = new Date(`${params.todayIso}T00:00:00Z`).getTime();
  const alerts: LifecycleAlertItem[] = [];

  for (const emp of params.employees) {
    if (emp.status !== 'ACTIVE') continue;

    if (emp.contractEndDate) {
      const endMs = new Date(`${emp.contractEndDate}T00:00:00Z`).getTime();
      const diffDays = Math.ceil((endMs - todayMs) / 86_400_000);
      if (diffDays <= 30) {
        const isProbation = emp.contractType === 'PROBATION';
        alerts.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.fullName,
          legalEntityName: emp.legalEntityName,
          alertType: isProbation ? 'PROBATION_ENDING' : 'CONTRACT_EXPIRING',
          severity: diffDays <= 7 ? 'HIGH' : 'MEDIUM',
          daysRemaining: diffDays,
          detail:
            diffDays < 0
              ? `${isProbation ? 'Thử việc' : 'Hợp đồng'} đã quá hạn ${Math.abs(diffDays)} ngày (${emp.contractEndDate}).`
              : `${isProbation ? 'Thử việc' : 'Hợp đồng'} hết hạn sau ${diffDays} ngày (${emp.contractEndDate}).`,
        });
      }
    }

    if (!emp.bankAccountNumber || emp.bankAccountNumber.trim().length < 6) {
      alerts.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        legalEntityName: emp.legalEntityName,
        alertType: 'MISSING_BANK_ACCOUNT',
        severity: 'MEDIUM',
        daysRemaining: null,
        detail: 'Chưa cập nhật số tài khoản ngân hàng (không thể xuất file UNC lương).',
      });
    }

    if (!emp.nationalId || emp.nationalId.trim().length < 9) {
      alerts.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        legalEntityName: emp.legalEntityName,
        alertType: 'MISSING_NATIONAL_ID',
        severity: 'HIGH',
        daysRemaining: null,
        detail: 'Thiếu số CCCD/CMND hợp lệ để kê khai thuế TNCN & BHXH.',
      });
    }
  }

  return alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'HIGH' ? -1 : 1;
    return (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999);
  });
}
