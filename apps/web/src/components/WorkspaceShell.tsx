'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Building2,
  CalendarClock,
  ExternalLink,
  Globe,
  LayoutDashboard,
  Lock,
  LogOut,
  Moon,
  Settings,
  Sun,
  UserCircle,
  Users,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/format';
import { useWorkspace } from './WorkspaceProvider';
import { GuidedAccessModal } from './GuidedAccessModal';

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations('nav');
  const {
    authMode,
    authenticated,
    sessionLoading,
    actorEmail,
    setActorEmail,
    selectedEntityId,
    setSelectedEntityId,
    dark,
    toggleDark,
    locale,
    setLocale,
    apiCtx,
    bootstrap,
    guidedError,
    setGuidedError,
    handleApiError,
    logout,
  } = useWorkspace();

  // Render clean full-screen layout on /login without sidebar/toolbar
  if (pathname === '/login') {
    return <>{children}</>;
  }

  if (sessionLoading || (authMode === 'oidc' && !authenticated)) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm" style={{ color: 'var(--ink-secondary)' }}>
        Đang xác thực phiên Enterprise SSO...
      </div>
    );
  }

  const payrollLocked = bootstrap ? !bootstrap.entitlement.allowedModules.includes('PAYROLL') : false;

  const navItems = [
    { href: '/', label: t('dashboard'), icon: LayoutDashboard, locked: false },
    { href: '/employees', label: t('employees'), icon: Users, locked: false },
    { href: '/attendance', label: t('attendance'), icon: CalendarClock, locked: false },
    { href: '/payroll', label: t('payroll'), icon: Wallet, locked: payrollLocked },
    { href: '/settings', label: t('settings'), icon: Settings, locked: false },
    { href: '/ess', label: t('ess'), icon: UserCircle, locked: false },
  ];

  async function handleNavClick(e: React.MouseEvent, href: string, locked: boolean) {
    if (locked && href === '/payroll') {
      e.preventDefault();
      try {
        await apiRequest('/api/v1/payroll/runs', apiCtx);
        router.push(href);
      } catch (err) {
        handleApiError(err);
      }
    }
  }

  return (
    <div className="flex min-h-screen">
      {/* macOS Source List Translucent Sidebar */}
      <aside className="apple-sidebar no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col justify-between p-4 lg:flex">
        <div className="space-y-6">
          <div className="flex items-center justify-between px-2 pt-1">
            <Link href="/" className="block">
              <div className="flex items-center gap-2">
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold text-white"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  Q
                </span>
                <span className="text-base font-semibold tracking-[-0.02em]">QHrm</span>
              </div>
              <p className="mt-1 text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                Multi-Tenant Enterprise HRM
              </p>
            </Link>
          </div>

          <nav className="space-y-1">
            <p
              className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.05em]"
              style={{ color: 'var(--ink-tertiary)' }}
            >
              {t('workspace')}
            </p>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === '/'
                  ? pathname === '/'
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={(e) => handleNavClick(e, item.href, item.locked)}
                  className="pressable flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-medium"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent-primary)' : 'var(--ink-primary)',
                  }}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {item.locked && <Lock className="h-3.5 w-3.5 opacity-60" />}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-hairline)' }}>
          {bootstrap && (
            <a
              href={bootstrap.ssoWorkspaceHubUrl}
              target="_blank"
              rel="noreferrer"
              className="pressable flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium"
              style={{ background: 'var(--surface-elevated)', boxShadow: 'var(--shadow-card)' }}
            >
              <span>{t('ssoHub')}</span>
              <ExternalLink className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
            </a>
          )}
          <div className="px-2 text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
            Auth: <strong>{authMode === 'oidc' ? 'OIDC PKCE' : 'LOCAL DEV'}</strong> · RLS + Vault KMS
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="apple-toolbar no-print sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
              <span className="text-sm font-semibold">
                {bootstrap?.enterprise.name ?? 'QHrm Enterprise'}
              </span>
            </div>

            {bootstrap && bootstrap.legalEntities.length > 0 && (
              <select
                aria-label="Chọn Pháp nhân"
                value={selectedEntityId}
                onChange={(e) => setSelectedEntityId(e.target.value)}
                className="rounded-xl px-3 py-1.5 text-xs font-medium outline-none"
                style={{
                  background: 'var(--surface-elevated)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--ink-primary)',
                }}
              >
                {bootstrap.actor.role === 'TENANT_ADMIN' && (
                  <option value="ALL">
                    {t('allEntities', { count: bootstrap.legalEntities.length })}
                  </option>
                )}
                {bootstrap.legalEntities.map((le) => (
                  <option key={le.id} value={le.id}>
                    {le.code} — {le.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-2">
            {authMode === 'local' && bootstrap && bootstrap.demoPersonas.length > 0 ? (
              <select
                aria-label="Chuyển đổi tài khoản Local Dev"
                value={actorEmail}
                onChange={(e) => {
                  setActorEmail(e.target.value);
                  toast.info(`Đã chuyển phiên local dev sang ${e.target.value}`);
                }}
                className="max-w-[240px] rounded-xl px-3 py-1.5 text-xs font-medium outline-none"
                style={{
                  background: 'var(--surface-elevated)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--ink-primary)',
                }}
              >
                {bootstrap.demoPersonas.map((p) => (
                  <option key={p.email} value={p.email}>
                    {p.displayName} · {ROLE_LABELS[p.role] ?? p.role} ({p.enterpriseName})
                  </option>
                ))}
              </select>
            ) : (
              bootstrap && (
                <div className="flex items-center gap-2">
                  <div className="hidden text-right sm:block">
                    <div className="text-xs font-semibold leading-tight">{bootstrap.actor.displayName}</div>
                    <div className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                      {ROLE_LABELS[bootstrap.actor.role] ?? bootstrap.actor.role}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={logout}
                    className="pressable inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
                    title="Đăng xuất SSO"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Đăng xuất</span>
                  </button>
                </div>
              )
            )}

            <button
              type="button"
              onClick={() => setLocale(locale === 'vi' ? 'en' : 'vi')}
              className="pressable inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
              aria-label="Switch Language VI / EN"
            >
              <Globe className="h-3.5 w-3.5" />
              {locale.toUpperCase()}
            </button>

            <button
              type="button"
              onClick={toggleDark}
              className="pressable rounded-xl p-2"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
              aria-label="Chuyển giao diện Sáng / Tối"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Mobile Nav Strip */}
        <div
          className="no-print flex gap-1.5 overflow-x-auto border-b px-4 py-2 lg:hidden"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          {navItems.map((item) => {
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={(e) => handleNavClick(e, item.href, item.locked)}
                className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium"
                style={{
                  background: active ? 'var(--accent-primary)' : 'var(--surface-subtle)',
                  color: active ? '#fff' : 'var(--ink-primary)',
                }}
              >
                {item.label}
              </Link>
            );
          })}
        </div>

        <main className="mx-auto w-full max-w-6xl flex-1 p-5 sm:p-7">{children}</main>
      </div>

      <GuidedAccessModal
        error={guidedError}
        onClose={() => setGuidedError(null)}
        onSubmit={async (reason) => {
          if (!guidedError) return;
          await apiRequest('/api/v1/iam/access-requests', apiCtx, {
            method: 'POST',
            body: JSON.stringify({
              moduleCode: guidedError.moduleCode ?? 'CORE_HR',
              action: guidedError.action,
              reason,
              routeTo: guidedError.routeTo,
            }),
          });
          toast.success('Đã gửi Guided Access Request tới SSO Control Plane.');
          await queryClient.invalidateQueries({ queryKey: ['iam-outbox'] });
        }}
      />
    </div>
  );
}
