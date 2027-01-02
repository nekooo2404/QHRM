'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Banknote,
  Check,
  FlaskConical,
  Plus,
  Sigma,
  Trash2,
  X,
} from 'lucide-react';
import type { PayrollAdjustmentDirection, PayrollAdjustmentTaxTreatment } from '@qhrm/shared';
import { apiRequest } from '@/lib/api';
import { formatVnd } from '@/lib/format';
import { useWorkspace } from './WorkspaceProvider';
import { SlideOverSheet } from './SlideOverSheet';

const FORMULA_PRESETS = [
  {
    name: 'Thưởng chuyên cần (<= 30p muộn)',
    code: 'CHUYEN_CAN',
    direction: 'ADDITION' as PayrollAdjustmentDirection,
    taxTreatment: 'TAXABLE' as PayrollAdjustmentTaxTreatment,
    expression: 'IF(lateMinutes <= 30, 500000, 0)',
  },
  {
    name: 'Phụ cấp ăn trưa theo ngày công (miễn thuế)',
    code: 'AN_TRUA',
    direction: 'ADDITION' as PayrollAdjustmentDirection,
    taxTreatment: 'NON_TAXABLE' as PayrollAdjustmentTaxTreatment,
    expression: 'ROUND(730000 * workedDays / standardWorkDays)',
  },
  {
    name: 'Khấu trừ đi muộn vượt 15 phút (trần 300k)',
    code: 'PHAT_MUON',
    direction: 'DEDUCTION' as PayrollAdjustmentDirection,
    taxTreatment: 'NON_TAXABLE' as PayrollAdjustmentTaxTreatment,
    expression: 'MIN(300000, MAX(0, (lateMinutes - 15) * 5000))',
  },
];

export function PayrollFormulasTab({ legalEntities }: { legalEntities: any[] }) {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [sheetOpen, setSheetOpen] = useState(false);

  const [form, setForm] = useState({
    code: '',
    name: '',
    legalEntityId: '',
    direction: 'ADDITION' as PayrollAdjustmentDirection,
    taxTreatment: 'TAXABLE' as PayrollAdjustmentTaxTreatment,
    expression: 'IF(lateMinutes <= 30, 500000, 0)',
    description: '',
    priority: 10,
    active: true,
  });

  // Live Sandbox Simulator state
  const [simVars, setSimVars] = useState({
    baseSalary: 20_000_000,
    standardWorkDays: 22,
    workedDays: 21,
    lateMinutes: 20,
    otWeekdayHours: 4,
  });
  const [simResult, setSimResult] = useState<{ valid: boolean; valueVnd?: number; error?: string } | null>(null);

  const { data } = useQuery({
    queryKey: ['payroll-formulas', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>('/api/v1/payroll/formulas', apiCtx),
  });

  const formulas: any[] = data?.items ?? [];
  const allowedVariables: string[] = data?.allowedVariables ?? [];

  async function handleSimulate(expr: string) {
    try {
      const res = await apiRequest<{ valid: boolean; valueVnd?: number; error?: string }>(
        '/api/v1/payroll/formulas/simulate',
        apiCtx,
        {
          method: 'POST',
          body: JSON.stringify({ expression: expr, variables: simVars }),
        },
      );
      setSimResult(res);
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSaveFormula(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/payroll/formulas', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          code: form.code.trim(),
          name: form.name.trim(),
          legalEntityId: form.legalEntityId || null,
          direction: form.direction,
          taxTreatment: form.taxTreatment,
          expression: form.expression.trim(),
          description: form.description.trim() || undefined,
          priority: Number(form.priority),
          active: form.active,
        }),
      });
      toast.success('Đã lưu công thức lương an toàn (Safe AST). Tự động áp dụng từ kỳ tính lương tiếp theo.');
      setSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['payroll-formulas'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteFormula(id: string) {
    if (!window.confirm('Bạn có chắc muốn xóa thành phần công thức lương này?')) return;
    try {
      await apiRequest(`/api/v1/payroll/formulas/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa thành phần công thức.');
      await queryClient.invalidateQueries({ queryKey: ['payroll-formulas'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Công thức Lương No-code (Safe AST Engine)</h2>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Tự cấu hình thưởng chuyên cần, phụ cấp theo công hoặc khấu trừ đi muộn bằng biểu thức an toàn (không dùng eval) và thử ngay trong Sandbox.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setSimResult(null);
            setSheetOpen(true);
          }}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" />
          Thêm công thức lương
        </button>
      </div>

      {formulas.length === 0 ? (
        <div className="apple-card p-8 text-center space-y-2">
          <Sigma className="mx-auto h-7 w-7" style={{ color: 'var(--accent-primary)' }} />
          <p className="text-sm font-semibold">Chưa có công thức lương tùy biến nào</p>
          <p className="mx-auto max-w-md text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Bấm &ldquo;Thêm công thức lương&rdquo; và chọn mẫu có sẵn (Thưởng chuyên cần, Ăn trưa theo công, Phạt đi muộn) để chạy thử ngay.
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {formulas.map((f: any) => (
            <div key={f.id} className="apple-card flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    {f.code}
                  </span>
                  <span className="text-sm font-semibold">{f.name}</span>
                  <span className={`badge ${f.direction === 'DEDUCTION' ? 'badge-danger' : 'badge-success'}`}>
                    {f.direction === 'DEDUCTION' ? 'Khấu trừ' : 'Cộng thêm'}
                  </span>
                  <span className="badge badge-neutral">
                    {f.taxTreatment === 'NON_TAXABLE' ? 'Miễn thuế TNCN' : 'Chịu thuế TNCN'}
                  </span>
                </div>
                <code
                  className="inline-block rounded-lg px-2.5 py-1 font-mono text-xs"
                  style={{ background: 'var(--surface-canvas)', color: 'var(--ink-primary)' }}
                >
                  {f.expression}
                </code>
              </div>
              <button
                type="button"
                onClick={() => void handleDeleteFormula(f.id)}
                className="btn-secondary px-2.5 py-1.5 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--status-danger)' }} />
              </button>
            </div>
          ))}
        </div>
      )}

      <SlideOverSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Tạo công thức lương No-code & Sandbox"
        description="Hỗ trợ toán tử +, -, *, /, hàm IF, MIN, MAX, ROUND, FLOOR, CEIL, ABS."
        width="lg"
      >
        <form onSubmit={handleSaveFormula} className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {FORMULA_PRESETS.map((p) => (
              <button
                key={p.code}
                type="button"
                onClick={() => {
                  setForm({
                    ...form,
                    code: p.code,
                    name: p.name,
                    direction: p.direction,
                    taxTreatment: p.taxTreatment,
                    expression: p.expression,
                  });
                  void handleSimulate(p.expression);
                }}
                className="badge badge-info cursor-pointer"
              >
                Mẫu: {p.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Mã công thức *</label>
              <input
                required
                className="field-input font-mono"
                placeholder="CHUYEN_CAN"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium">Tên khoản thu nhập / khấu trừ *</label>
              <input
                required
                className="field-input"
                placeholder="Thưởng chuyên cần"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Tính chất</label>
              <select
                className="field-input"
                value={form.direction}
                onChange={(e) => setForm({ ...form, direction: e.target.value as PayrollAdjustmentDirection })}
              >
                <option value="ADDITION">Cộng vào lương</option>
                <option value="DEDUCTION">Khấu trừ lương</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Thuế TNCN</label>
              <select
                className="field-input"
                value={form.taxTreatment}
                onChange={(e) => setForm({ ...form, taxTreatment: e.target.value as PayrollAdjustmentTaxTreatment })}
              >
                <option value="TAXABLE">Chịu thuế TNCN</option>
                <option value="NON_TAXABLE">Miễn thuế TNCN</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Pháp nhân áp dụng</label>
              <select
                className="field-input"
                value={form.legalEntityId}
                onChange={(e) => setForm({ ...form, legalEntityId: e.target.value })}
              >
                <option value="">Toàn doanh nghiệp</option>
                {legalEntities.map((le) => (
                  <option key={le.id} value={le.id}>
                    {le.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Biểu thức công thức (Safe AST) *</label>
            <textarea
              required
              rows={2}
              className="field-input font-mono text-xs"
              value={form.expression}
              onChange={(e) => setForm({ ...form, expression: e.target.value })}
            />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {allowedVariables.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setForm({ ...form, expression: `${form.expression} ${v}`.trim() })}
                  className="rounded-md px-1.5 py-0.5 font-mono text-[10px]"
                  style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {/* Sandbox Simulator Box */}
          <div className="rounded-xl p-3.5 space-y-3" style={{ background: 'var(--surface-canvas)' }}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <FlaskConical className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                Sandbox mô phỏng thử
              </span>
              <button
                type="button"
                onClick={() => void handleSimulate(form.expression)}
                className="btn-secondary px-3 py-1 text-xs"
              >
                Chạy thử công thức
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              <label>
                <span className="text-[10px]" style={{ color: 'var(--ink-tertiary)' }}>Lương CB</span>
                <input
                  type="number"
                  className="field-input mt-0.5 py-1 text-xs"
                  value={simVars.baseSalary}
                  onChange={(e) => setSimVars({ ...simVars, baseSalary: Number(e.target.value) })}
                />
              </label>
              <label>
                <span className="text-[10px]" style={{ color: 'var(--ink-tertiary)' }}>Ngày công</span>
                <input
                  type="number"
                  className="field-input mt-0.5 py-1 text-xs"
                  value={simVars.workedDays}
                  onChange={(e) => setSimVars({ ...simVars, workedDays: Number(e.target.value) })}
                />
              </label>
              <label>
                <span className="text-[10px]" style={{ color: 'var(--ink-tertiary)' }}>Phút muộn</span>
                <input
                  type="number"
                  className="field-input mt-0.5 py-1 text-xs"
                  value={simVars.lateMinutes}
                  onChange={(e) => setSimVars({ ...simVars, lateMinutes: Number(e.target.value) })}
                />
              </label>
              <label>
                <span className="text-[10px]" style={{ color: 'var(--ink-tertiary)' }}>Giờ OT</span>
                <input
                  type="number"
                  className="field-input mt-0.5 py-1 text-xs"
                  value={simVars.otWeekdayHours}
                  onChange={(e) => setSimVars({ ...simVars, otWeekdayHours: Number(e.target.value) })}
                />
              </label>
            </div>
            {simResult && (
              <div
                className="rounded-lg px-3 py-2 text-xs font-semibold tabular-nums"
                style={{
                  background: simResult.valid ? 'var(--status-success-bg)' : 'var(--status-danger-bg)',
                  color: simResult.valid ? 'var(--status-success)' : 'var(--status-danger)',
                }}
              >
                {simResult.valid
                  ? `Kết quả mô phỏng: ${formatVnd(simResult.valueVnd ?? 0)}`
                  : `Lỗi công thức: ${simResult.error}`}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" className="btn-primary">
              Lưu công thức
            </button>
          </div>
        </form>
      </SlideOverSheet>
    </div>
  );
}

export function SalaryAdvancesTab() {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const { data } = useQuery({
    queryKey: ['salary-advances', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<{ items: any[] }>('/api/v1/payroll/salary-advances', apiCtx),
  });

  const items = data?.items ?? [];

  async function handleDecide(id: string, decision: 'APPROVE' | 'REJECT') {
    try {
      await apiRequest(`/api/v1/payroll/salary-advances/${id}/decide`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      toast.success(
        decision === 'APPROVE'
          ? 'Đã duyệt tạm ứng & tự động tạo dòng khấu trừ thu hồi vào kỳ lương tháng này!'
          : 'Đã từ chối yêu cầu tạm ứng.',
      );
      await queryClient.invalidateQueries({ queryKey: ['salary-advances'] });
      await queryClient.invalidateQueries({ queryKey: ['payroll-adjustments'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold">Quản lý Tạm ứng lương (Trần 50% lương tích lũy)</h2>
        <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
          Mỗi khoản tạm ứng khi được phê duyệt sẽ tự động sinh khoản khấu trừ thu hồi (ADVANCE_RECOVERY) vào kỳ lương tương ứng.
        </p>
      </div>

      {items.length === 0 ? (
        <div className="apple-card p-8 text-center space-y-2">
          <Banknote className="mx-auto h-7 w-7" style={{ color: 'var(--accent-primary)' }} />
          <p className="text-sm font-semibold">Chưa có đề nghị tạm ứng lương nào</p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {items.map((adv: any) => (
            <div key={adv.id} className="apple-card flex flex-col justify-between gap-3 p-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    {adv.employeeName}{' '}
                    <span className="font-normal text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                      ({adv.employeeCode})
                    </span>
                  </span>
                  <span
                    className={`badge ${
                      adv.status === 'APPROVED'
                        ? 'badge-success'
                        : adv.status === 'REJECTED'
                          ? 'badge-danger'
                          : 'badge-warning'
                    }`}
                  >
                    {adv.status === 'APPROVED'
                      ? 'Đã duyệt (đã tạo khấu trừ)'
                      : adv.status === 'REJECTED'
                        ? 'Từ chối'
                        : 'Chờ duyệt'}
                  </span>
                </div>
                <p className="tabular-nums text-base font-bold" style={{ color: 'var(--accent-primary)' }}>
                  {formatVnd(adv.requestedAmountVnd)}
                </p>
                <p className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                  Kỳ {adv.periodMonth}/{adv.periodYear} · Hạn mức tối đa lúc xin: {formatVnd(adv.maxEligibleVnd)} ({adv.accruedRatioPct}%)
                </p>
                <p className="text-xs">{adv.reason}</p>
              </div>

              {adv.status === 'PENDING' && (
                <div className="flex justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--border-hairline)' }}>
                  <button
                    type="button"
                    onClick={() => void handleDecide(adv.id, 'REJECT')}
                    className="btn-secondary px-3 py-1.5 text-xs"
                  >
                    <X className="h-3.5 w-3.5" /> Từ chối
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDecide(adv.id, 'APPROVE')}
                    className="btn-primary px-3 py-1.5 text-xs"
                  >
                    <Check className="h-3.5 w-3.5" /> Duyệt &amp; Tạo khấu trừ
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
