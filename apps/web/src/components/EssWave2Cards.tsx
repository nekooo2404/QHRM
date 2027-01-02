'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Banknote, CheckCircle2, FileSignature, KeyRound, Send, ShieldCheck } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { formatVnd } from '@/lib/format';
import { useWorkspace } from './WorkspaceProvider';
import { SlideOverSheet } from './SlideOverSheet';

export function EssWave2Cards() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const myEmployeeId = bootstrap?.actor.employeeId ?? null;

  const [signTarget, setSignTarget] = useState<any>(null);
  const [otpInput, setOtpInput] = useState('');
  const [busyOtp, setBusyOtp] = useState(false);

  const [advanceSheetOpen, setAdvanceSheetOpen] = useState(false);
  const [advAmount, setAdvAmount] = useState('');
  const [advReason, setAdvReason] = useState('');

  const { data: rawEnvelopes = [] } = useQuery({
    queryKey: ['ess-esign-envelopes', apiCtx.actorEmail],
    queryFn: () => apiRequest<any[]>('/api/v1/core-hr/esign-envelopes', apiCtx),
  });

  const { data: advData } = useQuery({
    queryKey: ['ess-salary-advances', apiCtx.actorEmail],
    queryFn: () => apiRequest<{ myEligibility: any; items: any[] }>('/api/v1/payroll/salary-advances', apiCtx),
  });

  // Strictly scope ESS cards to the signed-in employee's own records (never mix colleagues for Admins/Managers)
  const envelopes = myEmployeeId
    ? rawEnvelopes.filter((env: any) => env.employeeId === myEmployeeId)
    : [];
  const myEligibility = advData?.myEligibility;
  const myAdvances = myEmployeeId
    ? (advData?.items ?? []).filter((adv: any) => adv.employeeId === myEmployeeId)
    : [];

  async function handleSendOtp(id: string) {
    setBusyOtp(true);
    try {
      const res = await apiRequest<{ sentTo: string }>(
        `/api/v1/core-hr/esign-envelopes/${id}/send-otp`,
        apiCtx,
        { method: 'POST' },
      );
      toast.success(`Đã gửi mã OTP 6 số tới email ${res.sentTo}.`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyOtp(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!signTarget || otpInput.length !== 6) return;
    setBusyOtp(true);
    try {
      await apiRequest(`/api/v1/core-hr/esign-envelopes/${signTarget.id}/sign`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ otpCode: otpInput }),
      });
      toast.success('Bạn đã ký điện tử OTP thành công!');
      setSignTarget(null);
      setOtpInput('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-esign-envelopes'] }),
        queryClient.invalidateQueries({ queryKey: ['esign-envelopes'] }),
        queryClient.invalidateQueries({ queryKey: ['documents'] }),
      ]);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyOtp(false);
    }
  }

  async function handleRequestAdvance(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(advAmount);
    if (!amount || !advReason.trim()) return;
    try {
      await apiRequest('/api/v1/payroll/salary-advances', apiCtx, {
        method: 'POST',
        body: JSON.stringify({ requestedAmountVnd: amount, reason: advReason.trim() }),
      });
      toast.success('Đã gửi yêu cầu tạm ứng lương tới Kế toán & Lãnh đạo!');
      setAdvAmount('');
      setAdvReason('');
      setAdvanceSheetOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-salary-advances'] }),
        queryClient.invalidateQueries({ queryKey: ['salary-advances'] }),
      ]);
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* OTP e-Sign Documents Card */}
      <section className="apple-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileSignature className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            Hợp đồng &amp; Văn bản ký điện tử OTP
          </div>
          <span className="badge badge-neutral tabular-nums">{envelopes.length}</span>
        </div>

        {envelopes.length === 0 ? (
          <p className="text-xs py-3" style={{ color: 'var(--ink-tertiary)' }}>
            Hiện chưa có hợp đồng hoặc phụ lục nào chờ bạn ký điện tử.
          </p>
        ) : (
          <div className="space-y-2">
            {envelopes.slice(0, 4).map((env: any) => (
              <div
                key={env.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs"
                style={{ background: 'var(--surface-canvas)' }}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{env.documentTitle}</div>
                  <div className="mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--ink-tertiary)' }}>
                    {env.status === 'SIGNED' ? (
                      <span className="inline-flex items-center gap-1" style={{ color: 'var(--status-success)' }}>
                        <ShieldCheck className="h-3.5 w-3.5" /> Đã ký &amp; lưu Vault
                      </span>
                    ) : env.status === 'PENDING_EMPLOYEE_OTP' ? (
                      <span style={{ color: 'var(--status-warning)' }}>Đang chờ bạn ký OTP</span>
                    ) : (
                      <span>Chờ đại diện công ty ký hoàn tất</span>
                    )}
                  </div>
                </div>
                {env.status === 'PENDING_EMPLOYEE_OTP' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSignTarget(env);
                      setOtpInput('');
                    }}
                    className="btn-primary min-h-[32px] px-3 py-1 text-xs"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Ký OTP
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Salary Advance Card */}
      <section className="apple-card flex flex-col justify-between gap-3 p-5">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Banknote className="h-4 w-4" style={{ color: 'var(--status-success)' }} />
              Tạm ứng lương linh hoạt
            </div>
            <button
              type="button"
              onClick={() => setAdvanceSheetOpen(true)}
              disabled={!myEligibility || myEligibility.remainingEligibleVnd < 100_000}
              className="btn-secondary min-h-[32px] px-3 py-1 text-xs"
            >
              Xin tạm ứng
            </button>
          </div>

          {myEligibility && (
            <div className="rounded-xl p-3 text-xs space-y-1" style={{ background: 'var(--surface-canvas)' }}>
              <div className="flex justify-between">
                <span style={{ color: 'var(--ink-secondary)' }}>Hạn mức có thể ứng hiện tại ({myEligibility.accruedCapRatioPct}% lương tích lũy)</span>
                <strong className="tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                  {formatVnd(myEligibility.remainingEligibleVnd)}
                </strong>
              </div>
              <p className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                Khoản tạm ứng được duyệt sẽ tự động khấu trừ vào kỳ lương tháng {myEligibility.periodMonth}/{myEligibility.periodYear}.
              </p>
            </div>
          )}

          {myAdvances.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {myAdvances.slice(0, 3).map((a: any) => (
                <div key={a.id} className="flex items-center justify-between text-xs">
                  <span className="tabular-nums font-medium">
                    {formatVnd(a.requestedAmountVnd)} · kỳ {a.periodMonth}/{a.periodYear}
                  </span>
                  <span
                    className={`badge ${
                      a.status === 'APPROVED'
                        ? 'badge-success'
                        : a.status === 'REJECTED'
                          ? 'badge-danger'
                          : 'badge-warning'
                    }`}
                  >
                    {a.status === 'APPROVED' ? 'Đã duyệt' : a.status === 'REJECTED' ? 'Từ chối' : 'Chờ duyệt'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* OTP Sign Slide-over */}
      <SlideOverSheet
        open={Boolean(signTarget)}
        onClose={() => setSignTarget(null)}
        title={signTarget?.documentTitle ?? 'Ký văn bản OTP'}
        description="Vui lòng đọc kỹ nội dung, bấm gửi mã OTP về email của bạn và xác nhận ký."
        width="lg"
      >
        {signTarget && (
          <div className="space-y-4">
            <pre
              className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl p-4 font-sans text-xs leading-relaxed"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-hairline)' }}
            >
              {signTarget.renderedBody}
            </pre>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                Nhận mã OTP 6 chữ số qua email công ty:
              </span>
              <button
                type="button"
                disabled={busyOtp}
                onClick={() => void handleSendOtp(signTarget.id)}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                <Send className="h-3.5 w-3.5" />
                Gửi mã OTP
              </button>
            </div>
            <form onSubmit={handleVerifyOtp} className="flex items-center gap-2">
              <input
                required
                maxLength={6}
                placeholder="Nhập 6 số OTP..."
                className="field-input max-w-[200px] font-mono tracking-widest"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <button type="submit" disabled={busyOtp || otpInput.length !== 6} className="btn-primary">
                <CheckCircle2 className="h-4 w-4" />
                Xác nhận ký
              </button>
            </form>
          </div>
        )}
      </SlideOverSheet>

      {/* Request Advance Slide-over */}
      <SlideOverSheet
        open={advanceSheetOpen}
        onClose={() => setAdvanceSheetOpen(false)}
        title="Đề nghị tạm ứng lương"
        description={
          myEligibility
            ? `Hạn mức tối đa còn lại hôm nay: ${formatVnd(myEligibility.remainingEligibleVnd)}`
            : 'Nhập số tiền cần tạm ứng.'
        }
      >
        <form onSubmit={handleRequestAdvance} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Số tiền muốn tạm ứng (VND) *</label>
            <input
              type="number"
              required
              min={100_000}
              max={myEligibility?.remainingEligibleVnd ?? 50_000_000}
              step={50_000}
              className="field-input tabular-nums"
              placeholder="VD: 2000000"
              value={advAmount}
              onChange={(e) => setAdvAmount(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Lý do tạm ứng *</label>
            <textarea
              required
              rows={3}
              className="field-input"
              placeholder="Nhập lý do ngắn gọn..."
              value={advReason}
              onChange={(e) => setAdvReason(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAdvanceSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" className="btn-primary">
              Gửi yêu cầu tạm ứng
            </button>
          </div>
        </form>
      </SlideOverSheet>
    </div>
  );
}
