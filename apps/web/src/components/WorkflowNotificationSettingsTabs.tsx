'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  GitBranch,
  Mail,
  Pencil,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import type { ApprovalStepApproverType, NotificationChannelType } from '@qhrm/shared';
import { apiRequest } from '@/lib/api';
import { useWorkspace } from './WorkspaceProvider';
import { SlideOverSheet } from './SlideOverSheet';

const REQUEST_TYPE_OPTIONS = [
  { value: 'LEAVE', label: 'Nghỉ phép' },
  { value: 'OVERTIME', label: 'Tăng ca (OT)' },
  { value: 'ATTENDANCE_CORRECTION', label: 'Giải trình công' },
  { value: 'EARLY_ARRIVAL', label: 'Đăng ký đi sớm' },
  { value: 'LATE_DEPARTURE', label: 'Đăng ký về muộn' },
  { value: 'ATTENDANCE_CLAIM', label: 'Khiếu nại sai công' },
] as const;

const APPROVER_OPTIONS: Array<{ value: ApprovalStepApproverType; label: string }> = [
  { value: 'LINE_MANAGER', label: 'Quản lý trực tiếp' },
  { value: 'ENTITY_HR_ADMIN', label: 'Nhân sự Pháp nhân (HR)' },
  { value: 'PAYROLL_ADMIN', label: 'Kế toán tiền lương' },
  { value: 'TENANT_ADMIN', label: 'Chủ doanh nghiệp / Giám đốc' },
];

const CHANNEL_META: Record<
  NotificationChannelType,
  { name: string; subtitle: string; endpointLabel: string; secretLabel: string; extraKey?: string; extraLabel?: string }
> = {
  ZALO_ZNS: {
    name: 'Zalo ZNS / OA',
    subtitle: 'Gửi thông báo duyệt đơn & nhắc công trực tiếp qua Zalo OA doanh nghiệp.',
    endpointLabel: 'API Endpoint (mặc định Zalo OpenAPI)',
    secretLabel: 'Zalo OA Access Token',
    extraKey: 'templateId',
    extraLabel: 'Template ID ZNS',
  },
  TELEGRAM: {
    name: 'Telegram Bot',
    subtitle: 'Đẩy cảnh báo đơn cần duyệt & ngoại lệ chấm công vào nhóm điều hành Telegram.',
    endpointLabel: 'Webhook tùy chọn (để trống dùng Telegram Bot API)',
    secretLabel: 'Bot Token',
    extraKey: 'chatId',
    extraLabel: 'Chat ID / Group ID',
  },
  MS_TEAMS: {
    name: 'Microsoft Teams',
    subtitle: 'Gửi thẻ thông báo vào kênh Microsoft Teams của phòng ban / quản lý.',
    endpointLabel: 'Incoming Webhook URL',
    secretLabel: 'Secret (tùy chọn)',
  },
  SLACK: {
    name: 'Slack',
    subtitle: 'Gửi thông báo tức thì vào kênh Slack nội bộ.',
    endpointLabel: 'Incoming Webhook URL',
    secretLabel: 'Secret (tùy chọn)',
  },
};

export function WorkflowRulesTab({ entities }: { entities: any[] }) {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    legalEntityId: '' as string,
    requestType: 'LEAVE' as string,
    priority: 20,
    minDaysOrHours: '' as string,
    maxDaysOrHours: '' as string,
    active: true,
    steps: [
      { approverType: 'LINE_MANAGER' as ApprovalStepApproverType, label: 'Quản lý trực tiếp' },
      { approverType: 'ENTITY_HR_ADMIN' as ApprovalStepApproverType, label: 'Nhân sự Pháp nhân' },
    ],
  });

  const { data: rules = [] } = useQuery({
    queryKey: ['workflow-rules', apiCtx.actorEmail],
    queryFn: () => apiRequest<any[]>('/api/v1/attendance-leave/workflow-rules', apiCtx),
  });

  function openCreate() {
    setEditingId(null);
    setForm({
      name: '',
      legalEntityId: '',
      requestType: 'LEAVE',
      priority: 20,
      minDaysOrHours: '',
      maxDaysOrHours: '',
      active: true,
      steps: [
        { approverType: 'LINE_MANAGER', label: 'Quản lý trực tiếp' },
        { approverType: 'ENTITY_HR_ADMIN', label: 'Nhân sự Pháp nhân' },
      ],
    });
    setSheetOpen(true);
  }

  function openEdit(r: any) {
    setEditingId(r.id);
    setForm({
      name: r.name,
      legalEntityId: r.legalEntityId ?? '',
      requestType: r.requestType,
      priority: r.priority ?? 10,
      minDaysOrHours: r.minDaysOrHours != null ? String(r.minDaysOrHours) : '',
      maxDaysOrHours: r.maxDaysOrHours != null ? String(r.maxDaysOrHours) : '',
      active: Boolean(r.active),
      steps: Array.isArray(r.steps) && r.steps.length > 0
        ? r.steps.map((s: any) =>
            typeof s === 'string'
              ? { approverType: s as ApprovalStepApproverType, label: '' }
              : { approverType: s.approverType as ApprovalStepApproverType, label: s.label ?? '' },
          )
        : [{ approverType: 'LINE_MANAGER', label: 'Quản lý trực tiếp' }],
    });
    setSheetOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        name: form.name.trim(),
        legalEntityId: form.legalEntityId || null,
        requestType: form.requestType,
        priority: Number(form.priority),
        minDaysOrHours: form.minDaysOrHours !== '' ? Number(form.minDaysOrHours) : null,
        maxDaysOrHours: form.maxDaysOrHours !== '' ? Number(form.maxDaysOrHours) : null,
        active: form.active,
        steps: form.steps.map((s) => ({
          approverType: s.approverType,
          label:
            s.label.trim() ||
            APPROVER_OPTIONS.find((o) => o.value === s.approverType)?.label ||
            s.approverType,
        })),
      };
      if (editingId) {
        await apiRequest(`/api/v1/attendance-leave/workflow-rules/${editingId}`, apiCtx, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        toast.success('Đã cập nhật quy tắc phê duyệt.');
      } else {
        await apiRequest('/api/v1/attendance-leave/workflow-rules', apiCtx, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('Đã tạo luồng phê duyệt đa cấp mới.');
      }
      setSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['workflow-rules'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Bạn có chắc muốn xóa quy tắc luồng phê duyệt này?')) return;
    try {
      await apiRequest(`/api/v1/attendance-leave/workflow-rules/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa quy tắc phê duyệt.');
      await queryClient.invalidateQueries({ queryKey: ['workflow-rules'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Luồng phê duyệt đa cấp theo điều kiện</h2>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Thiết lập chuỗi duyệt động (1–5 cấp) theo loại đơn, số ngày/giờ và pháp nhân. Nếu không có quy tắc tùy chỉnh khớp, hệ thống dùng luồng chuẩn QHRM.
          </p>
        </div>
        <button type="button" onClick={openCreate} className="btn-primary">
          <Plus className="h-4 w-4" />
          Thêm quy tắc duyệt
        </button>
      </div>

      {rules.length === 0 ? (
        <div className="apple-card p-8 text-center space-y-2">
          <GitBranch className="mx-auto h-7 w-7" style={{ color: 'var(--accent-primary)' }} />
          <p className="text-sm font-semibold">Đang dùng luồng phê duyệt mặc định của QHRM</p>
          <p className="mx-auto max-w-md text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Ví dụ: tạo quy tắc "Nghỉ phép &gt; 3 ngày" đi qua 3 cấp Quản lý trực tiếp → Nhân sự → Giám đốc.
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {rules.map((rule: any) => (
            <div key={rule.id} className="apple-card flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{rule.name}</span>
                  <span className="badge badge-info">
                    {REQUEST_TYPE_OPTIONS.find((o) => o.value === rule.requestType)?.label ?? rule.requestType}
                  </span>
                  <span className="badge badge-neutral">{rule.legalEntityName}</span>
                  {!rule.active && <span className="badge badge-warning">Đang tắt</span>}
                </div>
                <div className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                  Điều kiện:{' '}
                  {rule.minDaysOrHours != null || rule.maxDaysOrHours != null
                    ? `${rule.minDaysOrHours ?? 0} → ${rule.maxDaysOrHours ?? '∞'} ngày/giờ`
                    : 'Mọi mức ngày/giờ'}{' '}
                  · Ưu tiên: <span className="tabular-nums font-medium">{rule.priority}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {(rule.steps ?? []).map((step: any, idx: number) => (
                    <span key={idx} className="inline-flex items-center gap-1.5">
                      <span
                        className="rounded-lg px-2.5 py-1 text-xs font-medium"
                        style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
                      >
                        Cấp {idx + 1}: {step.label || APPROVER_OPTIONS.find((o) => o.value === step.approverType)?.label || step.approverType}
                      </span>
                      {idx < rule.steps.length - 1 && (
                        <ArrowRight className="h-3.5 w-3.5" style={{ color: 'var(--ink-tertiary)' }} />
                      )}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => openEdit(rule)} className="btn-secondary px-2.5 py-1.5 text-xs">
                  <Pencil className="h-3.5 w-3.5" />
                  Sửa
                </button>
                <button type="button" onClick={() => void handleDelete(rule.id)} className="btn-secondary px-2.5 py-1.5 text-xs">
                  <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--status-danger)' }} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <SlideOverSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editingId ? 'Sửa quy tắc phê duyệt' : 'Thêm quy tắc phê duyệt đa cấp'}
        description="Khi nhân viên gửi đơn khớp điều kiện, hệ thống sẽ tự động luân chuyển & gửi thông báo qua từng cấp."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Tên quy tắc *</label>
            <input
              required
              className="field-input"
              placeholder="VD: Nghỉ phép dài (> 3 ngày) cần Giám đốc duyệt"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Loại đơn</label>
              <select
                className="field-input"
                value={form.requestType}
                onChange={(e) => setForm({ ...form, requestType: e.target.value })}
              >
                {REQUEST_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Phạm vi pháp nhân</label>
              <select
                className="field-input"
                value={form.legalEntityId}
                onChange={(e) => setForm({ ...form, legalEntityId: e.target.value })}
              >
                <option value="">Toàn doanh nghiệp</option>
                {entities.map((le) => (
                  <option key={le.id} value={le.id}>
                    {le.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Từ (ngày/giờ)</label>
              <input
                type="number"
                step="0.5"
                min="0"
                className="field-input"
                placeholder="VD: 3"
                value={form.minDaysOrHours}
                onChange={(e) => setForm({ ...form, minDaysOrHours: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Đến (ngày/giờ)</label>
              <input
                type="number"
                step="0.5"
                min="0"
                className="field-input"
                placeholder="Để trống = ∞"
                value={form.maxDaysOrHours}
                onChange={(e) => setForm({ ...form, maxDaysOrHours: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Độ ưu tiên</label>
              <input
                type="number"
                min="0"
                max="1000"
                className="field-input"
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold">Chuỗi cấp phê duyệt ({form.steps.length} cấp)</label>
              {form.steps.length < 5 && (
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      steps: [
                        ...form.steps,
                        { approverType: 'TENANT_ADMIN', label: 'Chủ doanh nghiệp / Giám đốc' },
                      ],
                    })
                  }
                  className="text-xs font-medium hover:underline"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  + Thêm cấp duyệt
                </button>
              )}
            </div>
            {form.steps.map((step, idx) => (
              <div
                key={idx}
                className="flex items-center gap-2 rounded-xl p-2.5"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <span className="w-12 shrink-0 text-xs font-semibold">Cấp {idx + 1}</span>
                <select
                  className="field-input flex-1"
                  value={step.approverType}
                  onChange={(e) => {
                    const nextType = e.target.value as ApprovalStepApproverType;
                    const nextSteps = [...form.steps];
                    nextSteps[idx] = {
                      approverType: nextType,
                      label: APPROVER_OPTIONS.find((o) => o.value === nextType)?.label ?? nextType,
                    };
                    setForm({ ...form, steps: nextSteps });
                  }}
                >
                  {APPROVER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {form.steps.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setForm({ ...form, steps: form.steps.filter((_, i) => i !== idx) })
                    }
                    className="btn-secondary px-2 py-1.5"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
            />
            Kích hoạt quy tắc này ngay
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" className="btn-primary">
              Lưu quy tắc
            </button>
          </div>
        </form>
      </SlideOverSheet>
    </div>
  );
}

export function NotificationChannelsTab() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [testEmail, setTestEmail] = useState(bootstrap?.actor.email ?? '');
  const [sendingTest, setSendingTest] = useState(false);
  const [editingChannel, setEditingChannel] = useState<NotificationChannelType | null>(null);
  const [chForm, setChForm] = useState({
    enabled: true,
    endpointUrl: '',
    secretToken: '',
    extraValue: '',
    defaultPhone: '',
  });

  const { data } = useQuery({
    queryKey: ['notification-channels', apiCtx.actorEmail],
    queryFn: () => apiRequest<any>('/api/v1/notifications/channels', apiCtx),
  });

  const smtp = data?.smtp;
  const channels: any[] = data?.channels ?? [];

  async function handleSmtpTest(e: React.FormEvent) {
    e.preventDefault();
    if (!testEmail.trim()) return;
    setSendingTest(true);
    try {
      await apiRequest('/api/v1/notifications/smtp-test', apiCtx, {
        method: 'POST',
        body: JSON.stringify({ toEmail: testEmail.trim() }),
      });
      toast.success(`Đã gửi email kiểm tra thành công tới ${testEmail.trim()}!`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setSendingTest(false);
    }
  }

  function openChannelEdit(ch: any) {
    const type = ch.channelType as NotificationChannelType;
    const meta = CHANNEL_META[type];
    setEditingChannel(type);
    setChForm({
      enabled: Boolean(ch.enabled),
      endpointUrl: ch.endpointUrl ?? '',
      secretToken: '',
      extraValue: meta.extraKey ? String(ch.config?.[meta.extraKey] ?? '') : '',
      defaultPhone: String(ch.config?.defaultPhone ?? ''),
    });
  }

  async function handleSaveChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!editingChannel) return;
    const meta = CHANNEL_META[editingChannel];
    const nextConfig: Record<string, string> = {};
    if (meta.extraKey && chForm.extraValue.trim()) {
      nextConfig[meta.extraKey] = chForm.extraValue.trim();
    }
    if (editingChannel === 'ZALO_ZNS' && chForm.defaultPhone.trim()) {
      nextConfig.defaultPhone = chForm.defaultPhone.trim();
    }
    try {
      await apiRequest(`/api/v1/notifications/channels/${editingChannel}`, apiCtx, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: chForm.enabled,
          endpointUrl: chForm.endpointUrl.trim() || null,
          secretToken: chForm.secretToken.trim() || null,
          config: nextConfig,
        }),
      });
      toast.success(`Đã lưu cấu hình kênh ${meta.name}.`);
      setEditingChannel(null);
      await queryClient.invalidateQueries({ queryKey: ['notification-channels'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleTestChannel(channelType: NotificationChannelType) {
    try {
      await apiRequest(`/api/v1/notifications/channels/${channelType}/test`, apiCtx, {
        method: 'POST',
      });
      toast.success(`Đã gửi tin nhắn kiểm tra qua ${CHANNEL_META[channelType].name}!`);
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      {/* Real SMTP Status & Live Verification Card */}
      <div className="apple-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
            >
              <Mail className="h-5 w-5" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold">Máy chủ Email SMTP (Chấm công · Phiếu lương · Duyệt đơn)</h3>
                <span className={`badge ${smtp?.configured ? 'badge-success' : 'badge-warning'}`}>
                  {smtp?.configured ? 'Đã kết nối SMTP' : 'Chế độ chờ cấu hình'}
                </span>
              </div>
              <p className="mt-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                Host: <code className="font-mono">{smtp?.host ?? '—'}</code> · Cổng:{' '}
                <code className="font-mono">{smtp?.port ?? '—'}</code>{' '}
                {smtp?.secure ? '(SSL/TLS)' : '(STARTTLS)'} · Người gửi:{' '}
                <code className="font-mono">{smtp?.from ?? '—'}</code> · Hàng đợi:{' '}
                <span className="font-medium">{smtp?.queueMode ?? '—'}</span>
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSmtpTest} className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="email"
            required
            className="field-input max-w-xs"
            placeholder="Nhập email nhận thư kiểm tra..."
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
          />
          <button type="submit" disabled={sendingTest} className="btn-primary">
            <Send className="h-4 w-4" />
            {sendingTest ? 'Đang gửi...' : 'Gửi email kiểm tra'}
          </button>
        </form>
      </div>

      {/* Multi-Channel External Connectors */}
      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">Kênh thông báo tức thì theo doanh nghiệp</h3>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Chuông In-App &amp; Email luôn bật mặc định. Anh có thể đấu nối thêm Zalo ZNS, Telegram, MS Teams hoặc Slack cho doanh nghiệp.
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {channels.map((ch) => {
            const type = ch.channelType as NotificationChannelType;
            const meta = CHANNEL_META[type];
            return (
              <div key={type} className="apple-card flex flex-col justify-between gap-3 p-4">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bell className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                      <span className="text-sm font-semibold">{meta.name}</span>
                    </div>
                    <span className={`badge ${ch.enabled ? 'badge-success' : 'badge-neutral'}`}>
                      {ch.enabled ? 'Đang bật' : 'Đang tắt'}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                    {meta.subtitle}
                  </p>
                  {ch.hasSecretToken && (
                    <div className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--status-success)' }}>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Token đã lưu an toàn ({ch.secretTokenMasked})
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2">
                  {ch.enabled && (
                    <button
                      type="button"
                      onClick={() => void handleTestChannel(type)}
                      className="btn-secondary px-3 py-1.5 text-xs"
                    >
                      Gửi thử
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openChannelEdit(ch)}
                    className="btn-secondary px-3 py-1.5 text-xs"
                  >
                    Cấu hình
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <SlideOverSheet
        open={editingChannel !== null}
        onClose={() => setEditingChannel(null)}
        title={editingChannel ? `Cấu hình ${CHANNEL_META[editingChannel].name}` : 'Cấu hình kênh'}
        description="Token được lưu bảo mật theo từng doanh nghiệp và không bao giờ hiển thị nguyên văn ra trình duyệt."
      >
        {editingChannel && (
          <form onSubmit={handleSaveChannel} className="space-y-4">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={chForm.enabled}
                onChange={(e) => setChForm({ ...chForm, enabled: e.target.checked })}
              />
              Kích hoạt gửi thông báo qua {CHANNEL_META[editingChannel].name}
            </label>

            <div>
              <label className="mb-1 block text-xs font-medium">
                {CHANNEL_META[editingChannel].endpointLabel}
              </label>
              <input
                type="url"
                className="field-input"
                placeholder="https://..."
                value={chForm.endpointUrl}
                onChange={(e) => setChForm({ ...chForm, endpointUrl: e.target.value })}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">
                {CHANNEL_META[editingChannel].secretLabel}
              </label>
              <input
                type="password"
                className="field-input"
                placeholder="Để trống nếu giữ nguyên token cũ"
                value={chForm.secretToken}
                onChange={(e) => setChForm({ ...chForm, secretToken: e.target.value })}
              />
            </div>

            {CHANNEL_META[editingChannel].extraKey && (
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {CHANNEL_META[editingChannel].extraLabel}
                </label>
                <input
                  type="text"
                  className="field-input"
                  value={chForm.extraValue}
                  onChange={(e) => setChForm({ ...chForm, extraValue: e.target.value })}
                />
              </div>
            )}

            {editingChannel === 'ZALO_ZNS' && (
              <div>
                <label className="mb-1 block text-xs font-medium">
                  Số điện thoại nhận ZNS mặc định (84xxxxxxxxx)
                </label>
                <input
                  type="tel"
                  className="field-input"
                  placeholder="84901234567"
                  value={chForm.defaultPhone}
                  onChange={(e) => setChForm({ ...chForm, defaultPhone: e.target.value })}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingChannel(null)} className="btn-secondary">
                Hủy
              </button>
              <button type="submit" className="btn-primary">
                Lưu cấu hình
              </button>
            </div>
          </form>
        )}
      </SlideOverSheet>
    </div>
  );
}
