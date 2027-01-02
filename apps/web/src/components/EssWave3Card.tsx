'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Award, CheckCircle2, ClipboardCheck, UserCheck } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { formatVnd } from '@/lib/format';
import { useWorkspace } from './WorkspaceProvider';
import { SlideOverSheet } from './SlideOverSheet';

export function EssWave3Card() {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const [activeKpi, setActiveKpi] = useState<any>(null);
  const [kpiScores, setKpiScores] = useState<Record<string, { score: number; actual: string }>>({});
  const [kpiComment, setKpiComment] = useState('');

  const [activeProb, setActiveProb] = useState<any>(null);
  const [probScores, setProbScores] = useState<Record<string, number>>({});
  const [probReflection, setProbReflection] = useState('');
  const [busy, setBusy] = useState(false);

  const { data } = useQuery({
    queryKey: ['ess-performance', apiCtx.actorEmail],
    queryFn: () => apiRequest<any>('/api/v1/performance/overview', apiCtx),
  });

  const myKpis = (data?.evaluations ?? []).filter((e: any) => e.isMine);
  const myProbs = (data?.probationReviews ?? []).filter((p: any) => p.isMine);

  if (myKpis.length === 0 && myProbs.length === 0) {
    return null;
  }

  function openKpiSelf(ev: any) {
    const map: Record<string, { score: number; actual: string }> = {};
    for (const it of ev.items ?? []) {
      map[it.id] = { score: it.selfScore ?? 85, actual: it.actualValue ?? '' };
    }
    setKpiScores(map);
    setKpiComment(ev.selfComment ?? '');
    setActiveKpi(ev);
  }

  async function submitKpiSelf(e: React.FormEvent) {
    e.preventDefault();
    if (!activeKpi) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/performance/evaluations/${activeKpi.id}/self-review`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          items: (activeKpi.items ?? []).map((it: any) => ({
            id: it.id,
            selfScore: Number(kpiScores[it.id]?.score ?? 85),
            actualValue: kpiScores[it.id]?.actual || undefined,
          })),
          selfComment: kpiComment.trim() || undefined,
        }),
      });
      toast.success('Đã gửi phiếu tự đánh giá KPI tới Quản lý trực tiếp.');
      setActiveKpi(null);
      await queryClient.invalidateQueries({ queryKey: ['ess-performance'] });
      await queryClient.invalidateQueries({ queryKey: ['performance-overview'] });
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function openProbSelf(pr: any) {
    const map: Record<string, number> = {};
    for (const c of pr.criteriaScores ?? []) {
      map[c.key] = c.selfScore ?? 4;
    }
    setProbScores(map);
    setProbReflection(pr.selfReflection ?? '');
    setActiveProb(pr);
  }

  async function submitProbSelf(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProb) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/performance/probation-reviews/${activeProb.id}/self-review`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          criteriaScores: (activeProb.criteriaScores ?? []).map((c: any) => ({
            key: c.key,
            selfScore: Number(probScores[c.key] ?? 4),
          })),
          selfReflection: probReflection.trim(),
        }),
      });
      toast.success('Đã gửi bản tự đánh giá thử việc 60 ngày.');
      setActiveProb(null);
      await queryClient.invalidateQueries({ queryKey: ['ess-performance'] });
      await queryClient.invalidateQueries({ queryKey: ['performance-overview'] });
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="apple-card p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Award className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
          <div>
            <h2 className="text-base font-semibold">Đánh giá KPI & Thử việc của tôi</h2>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Hoàn thành tự đánh giá định kỳ và theo dõi xếp loại thưởng KPI cá nhân
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        {myProbs.map((pr: any) => (
          <div
            key={pr.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3.5"
            style={{ background: 'var(--surface-canvas)' }}
          >
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <UserCheck className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                Đánh giá thử việc 60 ngày ({pr.probationStartDate} → {pr.probationEndDate})
              </div>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                {pr.status === 'COMPLETED'
                  ? `Kết quả: ${pr.overallScorePct}% · ${
                      pr.recommendation === 'PASS_TO_OFFICIAL' ? 'Đạt thử việc (HĐ chính thức)' : pr.recommendation
                    }`
                  : pr.status === 'PENDING_SELF'
                    ? 'Vui lòng hoàn thành phần tự đánh giá thử việc.'
                    : 'Đã gửi tự đánh giá — đang chờ Quản lý phê duyệt.'}
              </p>
            </div>
            {pr.status !== 'COMPLETED' ? (
              <button type="button" onClick={() => openProbSelf(pr)} className="btn-primary min-h-[36px] px-3 py-1 text-xs">
                <ClipboardCheck className="h-3.5 w-3.5" />
                {pr.status === 'PENDING_SELF' ? 'Tự đánh giá ngay' : 'Cập nhật tự đánh giá'}
              </button>
            ) : (
              <span className="badge badge-success">
                <CheckCircle2 className="mr-1 inline h-3 w-3" />
                Đã hoàn tất
              </span>
            )}
          </div>
        ))}

        {myKpis.map((ev: any) => (
          <div
            key={ev.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3.5"
            style={{ background: 'var(--surface-canvas)' }}
          >
            <div>
              <p className="text-sm font-semibold">
                KPI {ev.cycleName} <span className="text-xs font-normal opacity-70">({ev.cycleCode})</span>
              </p>
              <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                {ev.status === 'FINALIZED'
                  ? `Điểm chính thức: ${ev.finalScore}/100 · Xếp loại ${ev.grade} · Thưởng KPI: ${formatVnd(ev.approvedBonusVnd)}`
                  : ev.selfScore !== null
                    ? `Bạn đã tự chấm ${ev.selfScore}/100 — đang chờ Quản lý đánh giá.`
                    : 'Chưa gửi tự đánh giá KPI kỳ này.'}
              </p>
            </div>
            {ev.status !== 'FINALIZED' ? (
              <button type="button" onClick={() => openKpiSelf(ev)} className="btn-primary min-h-[36px] px-3 py-1 text-xs">
                {ev.status === 'PENDING_SELF' ? 'Tự đánh giá KPI' : 'Sửa tự đánh giá'}
              </button>
            ) : (
              <span className="badge badge-info">
                Xếp loại {ev.grade} {ev.payrollAdjustmentId ? '· Đã tính vào lương' : ''}
              </span>
            )}
          </div>
        ))}
      </div>

      {/* KPI Self-Review Sheet */}
      <SlideOverSheet
        open={Boolean(activeKpi)}
        onClose={() => setActiveKpi(null)}
        title={activeKpi ? `Tự đánh giá KPI — ${activeKpi.cycleName}` : 'Tự đánh giá KPI'}
      >
        {activeKpi && (
          <form onSubmit={submitKpiSelf} className="space-y-4">
            {(activeKpi.items ?? []).map((it: any) => (
              <div key={it.id} className="rounded-xl p-3.5 space-y-2" style={{ background: 'var(--surface-canvas)' }}>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">{it.title}</span>
                  <span className="badge badge-neutral">{it.weightPct}%</span>
                </div>
                <p className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                  Mục tiêu: {it.targetValue}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[11px] font-medium">
                    Điểm tự chấm (0–100)
                    <input
                      type="number"
                      min={0}
                      max={100}
                      required
                      className="field-input mt-0.5 py-1.5 tabular-nums"
                      value={kpiScores[it.id]?.score ?? 85}
                      onChange={(e) =>
                        setKpiScores({
                          ...kpiScores,
                          [it.id]: { ...(kpiScores[it.id] ?? { actual: '' }), score: Number(e.target.value) },
                        })
                      }
                    />
                  </label>
                  <label className="block text-[11px] font-medium">
                    Kết quả đạt được
                    <input
                      className="field-input mt-0.5 py-1.5"
                      value={kpiScores[it.id]?.actual ?? ''}
                      onChange={(e) =>
                        setKpiScores({
                          ...kpiScores,
                          [it.id]: { ...(kpiScores[it.id] ?? { score: 85 }), actual: e.target.value },
                        })
                      }
                      placeholder="VD: 98%"
                    />
                  </label>
                </div>
              </div>
            ))}
            <label className="block text-xs font-medium">
              Tự nhận xét & kết quả nổi bật
              <textarea
                rows={3}
                className="field-input mt-1"
                value={kpiComment}
                onChange={(e) => setKpiComment(e.target.value)}
                placeholder="Chia sẻ các kết quả chính bạn đã hoàn thành trong kỳ..."
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setActiveKpi(null)} className="btn-secondary">
                Hủy
              </button>
              <button type="submit" disabled={busy} className="btn-primary">
                Gửi tự đánh giá
              </button>
            </div>
          </form>
        )}
      </SlideOverSheet>

      {/* Probation Self-Review Sheet */}
      <SlideOverSheet
        open={Boolean(activeProb)}
        onClose={() => setActiveProb(null)}
        title="Tự đánh giá thử việc 60 ngày"
      >
        {activeProb && (
          <form onSubmit={submitProbSelf} className="space-y-4">
            {(activeProb.criteriaScores ?? []).map((c: any) => (
              <div
                key={c.key}
                className="flex items-center justify-between gap-2 rounded-xl p-3 text-xs"
                style={{ background: 'var(--surface-canvas)' }}
              >
                <div>
                  <p className="font-medium">{c.label}</p>
                  <p className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                    Tỷ trọng {c.weightPct}%
                  </p>
                </div>
                <select
                  className="field-input w-24 py-1 text-xs"
                  value={probScores[c.key] ?? 4}
                  onChange={(e) => setProbScores({ ...probScores, [c.key]: Number(e.target.value) })}
                >
                  <option value={5}>5 / 5</option>
                  <option value={4}>4 / 5</option>
                  <option value={3}>3 / 5</option>
                  <option value={2}>2 / 5</option>
                  <option value={1}>1 / 5</option>
                </select>
              </div>
            ))}
            <label className="block text-xs font-medium">
              Tổng kết quá trình thử việc 60 ngày
              <textarea
                required
                rows={4}
                className="field-input mt-1"
                value={probReflection}
                onChange={(e) => setProbReflection(e.target.value)}
                placeholder="Các công việc đã hoàn thành, điều học hỏi được và đề xuất hỗ trợ khi lên chính thức..."
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setActiveProb(null)} className="btn-secondary">
                Hủy
              </button>
              <button type="submit" disabled={busy} className="btn-primary">
                Gửi tự đánh giá thử việc
              </button>
            </div>
          </form>
        )}
      </SlideOverSheet>
    </section>
  );
}
