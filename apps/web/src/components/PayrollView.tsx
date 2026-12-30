'use client';

import { useState } from 'react';
import { Calculator, CheckCircle2, Download, FileText, KeyRound, Lock, Mail, Send, ShieldCheck } from 'lucide-react';
import type { PayrollRunStatus, PayslipPasswordRule } from '@qhrm/shared';
import { PAYROLL_STATUS_LABELS, formatVnd } from '@/lib/format';
import { API_BASE, type ApiContextHeaders } from '@/lib/api';
import { PayslipSheet, type PayslipViewItem } from './PayslipSheet';

export interface PayrollRunViewItem {
  id: string;
  legalEntityId: string;
  legalEntityCode: string;
  legalEntityName: string;
  periodYear: number;
  periodMonth: number;
  standardWorkDays: number;
  policyEffectiveFrom: string;
  status: PayrollRunStatus;
  totalGrossVnd: number;
  totalNetVnd: number;
  totalEmployerCostVnd: number;
  variancePct: number;
  lockedAt: string | null;
}

interface Props {
  runs: PayrollRunViewItem[];
  payslips: PayslipViewItem[];
  selectedRunId: string | null;
  legalEntities: Array<{ id: string; code: string; name: string }>;
  passwordPolicy: { rule: PayslipPasswordRule; customPrefix?: string; customHint?: string };
  payslipEmails: Array<{
    id: string;
    to: string;
    subject: string;
    bodyText: string;
    attachmentFileName?: string;
    passwordHint?: string;
    sentAt: string;
  }>;
  apiCtx: ApiContextHeaders;
  onSelectRun: (runId: string) => void;
  onCalculateNewRun: (legalEntityId: string) => Promise<void>;
  onTransitionRun: (runId: string, targetStatus: PayrollRunStatus) => Promise<void>;
  onUpdatePasswordPolicy: (policy: { rule: PayslipPasswordRule; customPrefix?: string; customHint?: string }) => Promise<void>;
  onSendPayslipEmails: (runId: string) => Promise<void>;
}

const NEXT_STEP: Partial<Record<PayrollRunStatus, { target: PayrollRunStatus; label: string }>> = {
  CALCULATED: { target: 'REVIEWED', label: 'Xác nhận kiểm soát (REVIEWED)' },
  REVIEWED: { target: 'APPROVED', label: 'Phê duyệt bảng lương (APPROVED)' },
  APPROVED: { target: 'LOCKED', label: 'Chốt bất biến & Phát hành (LOCKED)' },
};

export function PayrollView({
  runs,
  payslips,
  selectedRunId,
  legalEntities,
  passwordPolicy,
  payslipEmails,
  apiCtx,
  onSelectRun,
  onCalculateNewRun,
  onTransitionRun,
  onUpdatePasswordPolicy,
  onSendPayslipEmails,
}: Props) {
  const [activePayslip, setActivePayslip] = useState<PayslipViewItem | null>(null);
  const [rule, setRule] = useState<PayslipPasswordRule>(passwordPolicy.rule);
  const [customPrefix, setCustomPrefix] = useState(passwordPolicy.customPrefix ?? 'QTS@');
  const [customHint, setCustomHint] = useState(passwordPolicy.customHint ?? '');
  const [notice, setNotice] = useState('');

  const selectedRun = runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;
  const nextStep = selectedRun ? NEXT_STEP[selectedRun.status] : undefined;

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    await onUpdatePasswordPolicy({
      rule,
      customPrefix: rule === 'CUSTOM_PREFIX_CCCD' ? customPrefix : undefined,
      customHint: customHint.trim() || undefined,
    });
    setNotice('Đã lưu cấu hình mật khẩu PDF phiếu lương.');
    setTimeout(() => setNotice(''), 3000);
  }

  async function handleSendPayslips() {
    if (!selectedRun) return;
    await onSendPayslipEmails(selectedRun.id);
    setNotice('Đã gửi email PDF bảng lương có mật khẩu cho từng nhân sự.');
    setTimeout(() => setNotice(''), 3500);
  }

  function downloadEncryptedPdf(payslipId: string, employeeCode: string) {
    fetch(`${API_BASE}/api/v1/payroll/payslips/${payslipId}/pdf`, {
      headers: { 'x-actor-email': apiCtx.actorEmail },
    })
      .then((r) => r.blob())
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `PhieuLuong_${employeeCode}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
      });
  }

  return (
    <div className="space-y-6">
      {/* Runs Selector + Calculate Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {runs.map((run) => {
            const active = selectedRun?.id === run.id;
            return (
              <button
                key={run.id}
                type="button"
                onClick={() => onSelectRun(run.id)}
                className="pressable rounded-xl px-4 py-2 text-left text-sm"
                style={{
                  background: active ? 'var(--accent-primary)' : 'var(--surface-elevated)',
                  color: active ? '#ffffff' : 'var(--ink-primary)',
                  boxShadow: active ? 'none' : 'var(--shadow-card)',
                }}
              >
                <div className="font-semibold">
                  {run.legalEntityCode} · Tháng {run.periodMonth}/{run.periodYear}
                </div>
                <div className="text-xs opacity-80">{PAYROLL_STATUS_LABELS[run.status]}</div>
              </button>
            );
          })}
        </div>

        {legalEntities.length > 0 && (
          <button
            type="button"
            onClick={() => onCalculateNewRun(legalEntities[legalEntities.length - 1].id)}
            className="pressable inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium"
            style={{ background: 'var(--surface-elevated)', boxShadow: 'var(--shadow-card)' }}
          >
            <Calculator className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            Tính lương kỳ mới ({legalEntities[legalEntities.length - 1].code})
          </button>
        )}
      </div>

      {/* Password-Protected PDF Policy & Automated Email Dispatch */}
      <form onSubmit={handleSavePolicy} className="apple-card space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            <h3 className="text-sm font-semibold">Cấu hình Mật khẩu PDF Phiếu lương & Gửi Email tự động (1-1)</h3>
          </div>
          {notice && <span className="text-xs font-medium" style={{ color: 'var(--status-success)' }}>{notice}</span>}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <select
            value={rule}
            onChange={(e) => setRule(e.target.value as PayslipPasswordRule)}
            className="rounded-xl px-3 py-2 text-sm outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="CCCD">Mặc định: Số CCCD (12 số)</option>
            <option value="PHONE">Số điện thoại nhân sự</option>
            <option value="EMPLOYEE_CODE">Mã nhân viên</option>
            <option value="CUSTOM_PREFIX_CCCD">Tiền tố tùy biến + 6 số cuối CCCD</option>
          </select>
          {rule === 'CUSTOM_PREFIX_CCCD' ? (
            <input
              value={customPrefix}
              onChange={(e) => setCustomPrefix(e.target.value)}
              placeholder="Tiền tố (vd: QTS@)"
              className="rounded-xl px-3 py-2 text-sm outline-none"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            />
          ) : (
            <input
              value={customHint}
              onChange={(e) => setCustomHint(e.target.value)}
              placeholder="Câu hướng dẫn mật khẩu trong email (để trống = tự động)"
              className="rounded-xl px-3 py-2 text-sm outline-none"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            />
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              className="pressable flex-1 rounded-xl px-3 py-2 text-xs font-medium"
              style={{ background: 'var(--surface-subtle)' }}
            >
              Lưu quy tắc
            </button>
            <button
              type="button"
              onClick={handleSendPayslips}
              disabled={!selectedRun}
              className="pressable inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-white"
              style={{ background: 'var(--accent-primary)' }}
            >
              <Send className="h-3.5 w-3.5" />
              Gửi Email PDF
            </button>
          </div>
        </div>
      </form>

      {/* Selected Run Executive Brief */}
      {selectedRun && (
        <div className="apple-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                Monthly Payroll Brief · Chính sách hiệu lực từ {selectedRun.policyEffectiveFrom}
              </p>
              <h3 className="mt-1 text-lg font-semibold tracking-[-0.015em]">
                {selectedRun.legalEntityName} — Tháng {selectedRun.periodMonth}/{selectedRun.periodYear}
              </h3>
              <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                Công chuẩn: {selectedRun.standardWorkDays} ngày · Biến động Net so với kỳ trước:{' '}
                <strong style={{ color: 'var(--ink-primary)' }}>
                  {selectedRun.variancePct >= 0 ? '+' : ''}
                  {selectedRun.variancePct}%
                </strong>
              </p>
            </div>

            <div className="flex items-center gap-2">
              {selectedRun.status === 'LOCKED' ? (
                <span className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                  <Lock className="h-3.5 w-3.5" />
                  Đã chốt bất biến (Immutable Snapshot)
                </span>
              ) : (
                nextStep && (
                  <button
                    type="button"
                    onClick={() => onTransitionRun(selectedRun.id, nextStep.target)}
                    className="pressable inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium text-white"
                    style={{ background: 'var(--accent-primary)' }}
                  >
                    {nextStep.target === 'LOCKED' ? <Lock className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
                    {nextStep.label}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
              <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Tổng thu nhập Gross</p>
              <p className="tabular-nums mt-1 text-xl font-semibold">{formatVnd(selectedRun.totalGrossVnd)}</p>
            </div>
            <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
              <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Tổng thực lĩnh Net</p>
              <p className="tabular-nums mt-1 text-xl font-semibold" style={{ color: 'var(--accent-primary)' }}>{formatVnd(selectedRun.totalNetVnd)}</p>
            </div>
            <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
              <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>BHXH/BHYT/BHTN/KPCĐ DN đóng</p>
              <p className="tabular-nums mt-1 text-xl font-semibold">{formatVnd(selectedRun.totalEmployerCostVnd)}</p>
            </div>
          </div>
        </div>
      )}

      {/* Email Dispatch Preview */}
      {payslipEmails.length > 0 && (
        <div className="apple-card p-5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Mail className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            Mẫu Email Phiếu lương PDF có mật khẩu vừa gửi ({payslipEmails.length} email)
          </div>
          <div className="mt-3 rounded-xl p-4 text-xs whitespace-pre-wrap" style={{ background: 'var(--surface-canvas)' }}>
            <strong>To:</strong> {payslipEmails[0].to}
            {'\n'}
            <strong>Subject:</strong> {payslipEmails[0].subject}
            {'\n'}
            <strong>Attachment:</strong> {payslipEmails[0].attachmentFileName} (PDF Encrypted)
            {'\n\n'}
            {payslipEmails[0].bodyText}
          </div>
        </div>
      )}

      {/* Payslips Table */}
      <div className="apple-card overflow-hidden">
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
          <h3 className="text-sm font-semibold">Chi tiết Bảng lương & Phiếu lương ({payslips.length})</h3>
          <span className="inline-flex items-center gap-1 text-xs" style={{ color: 'var(--status-success)' }}>
            <CheckCircle2 className="h-3.5 w-3.5" />
            Gross → Net · Thuế TNCN 7 bậc · Trần BHXH 46,8tr
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                <th className="px-4 py-3 font-semibold">Nhân sự</th>
                <th className="px-4 py-3 font-semibold text-right">Gross</th>
                <th className="px-4 py-3 font-semibold text-right">BH NLĐ</th>
                <th className="px-4 py-3 font-semibold text-right">Thuế TNCN</th>
                <th className="px-4 py-3 font-semibold text-right">Thực lĩnh (Net)</th>
                <th className="px-4 py-3 font-semibold text-right">Phiếu lương</th>
              </tr>
            </thead>
            <tbody>
              {payslips.map((s) => {
                const empIns = s.employeeBhxhVnd + s.employeeBhytVnd + s.employeeBhtnVnd;
                return (
                  <tr key={s.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{s.employeeName}</div>
                      <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{s.employeeCode} · {s.departmentName}</div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatVnd(s.grossIncomeVnd)}</td>
                    <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--status-danger)' }}>-{formatVnd(empIns)}</td>
                    <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--status-danger)' }}>-{formatVnd(s.pitVnd)}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold" style={{ color: 'var(--accent-primary)' }}>{formatVnd(s.netPayVnd)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActivePayslip(s)}
                          className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                          style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
                        >
                          <FileText className="h-3.5 w-3.5" />
                          Xem
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadEncryptedPdf(s.id, s.employeeCode)}
                          className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-white"
                          style={{ background: 'var(--accent-primary)' }}
                          title="Tải file PDF bảo vệ bằng mật khẩu"
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <PayslipSheet
        payslip={activePayslip}
        periodLabel={selectedRun ? `Tháng ${selectedRun.periodMonth}/${selectedRun.periodYear}` : ''}
        legalEntityName={selectedRun?.legalEntityName ?? ''}
        onClose={() => setActivePayslip(null)}
      />
    </div>
  );
}
