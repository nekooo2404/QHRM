'use client';

import { useEffect, useState, type ReactNode } from 'react';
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
  Search,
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
import { CommandPalette } from './CommandPalette';

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations('nav');
  const [cmdOpen, setCmdOpen] = useState(false);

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

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Render clean full-screen layout on /login without sidebar/toolbar
  if (pathname === '/login') {
    return <>{children}</>;
  }

  if (sessionLoading || (authMode === 'oidc' && !authenticated)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm" style={{ color: 'var(--ink-secondary)' }}>
        <div
          className="flex h-11 w-11 items-center justify-center rounded-2xl text-base font-bold text-white"
          style={{ background: 'var(--accent-primary)' }}
        >
          Q
        </div>
        <p>Đang kết nối không gian làm việc...</p>
      </div>
    );
  }

  const payrollLocked = bootstrap ? !bootstrap.entitlement.allowedModules.includes('PAYROLL') : false;
  const isEmployeeOnly = bootstrap?.actor.role === 'EMPLOYEE';

  const personalNav = [
    { href: '/ess', label: t('ess'), shortLabel: 'Cá nhân', icon: UserCircle, locked: false },
  ];

  const managementNav = [
    { href: '/', label: t('dashboard'), shortLabel: 'Tổng quan', icon: LayoutDashboard, locked: false },
    ...(!isEmployeeOnly
      ? [
          { href: '/employees', label: t('employees'), shortLabel: 'Nhân sự', icon: Users, locked: false },
          { href: '/attendance', label: t('attendance'), shortLabel: 'Công', icon: CalendarClock, locked: false },
          { href: '/payroll', label: t('payroll'), shortLabel: 'Lương', icon: Wallet, locked: payrollLocked },
          { href: '/settings', label: t('settings'), shortLabel: 'Cài đặt', icon: Settings, locked: false },
        ]
      : []),
  ];

  // iOS HIG mobile bottom tabs: maximum 5 tabs, crisp icons + short labels
  const mobileTabs = isEmployeeOnly
    ? [
        { href: '/ess', label: 'Cá nhân', icon: UserCircle, locked: false },
        { href: '/', label: 'Tổng quan', icon: LayoutDashboard, locked: false },
      ]
    : [
        { href: '/', label: 'Tổng quan', icon: LayoutDashboard, locked: false },
        { href: '/employees', label: 'Nhân sự', icon: Users, locked: false },
        { href: '/attendance', label: 'Công', icon: CalendarClock, locked: false },
        { href: '/payroll', label: 'Lương', icon: Wallet, locked: payrollLocked },
        { href: '/ess', label: 'Cá nhân', icon: UserCircle, locked: false },
      ];

  const actorInitial = (bootstrap?.actor.displayName ?? 'Q').trim().charAt(0).toUpperCase();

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

  function isActive(href: string) {
    return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <div className="flex min-h-screen">
      {/* Desktop macOS Source List Translucent Sidebar */}
      <aside className="apple-sidebar no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col justify-between p-4 lg:flex">
        <div className="space-y-5">
          {/* Brand */}
          <div className="px-2 pt-1">
            <Link href={isEmployeeOnly ? '/ess' : '/'} className="flex items-center gap-2.5">
              <span
                className="flex h-8 w-8 items-center justify-center rounded-xl text-sm font-bold text-white shadow-sm"
                style={{ background: 'var(--accent-primary)' }}
              >
                Q
              </span>
              <div className="min-w-0">
                <div className="text-base font-semibold leading-tight tracking-[-0.02em]">QHrm</div>
                <div className="truncate text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                  {bootstrap?.enterprise.name ?? 'Quản trị Nhân sự'}
                </div>
              </div>
            </Link>
          </div>

          {/* Quick Search Trigger */}
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="pressable flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs"
            style={{
              background: 'var(--surface-elevated)',
              boxShadow: 'var(--shadow-card)',
              color: 'var(--ink-tertiary)',
            }}
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              {t('quickSearch')}
            </span>
            <kbd
              className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
              style={{ background: 'var(--surface-subtle)' }}
            >
              Ctrl K
            </kbd>
          </button>

          {/* Navigation Groups */}
          <nav className="space-y-5" aria-label="Điều hướng chính">
            {isEmployeeOnly ? (
              <NavSection
                title={t('personal')}
                items={[...personalNav, ...managementNav]}
                isActive={isActive}
                onNavClick={handleNavClick}
              />
            ) : (
              <>
                <NavSection
                  title={t('workspace')}
                  items={managementNav}
                  isActive={isActive}
                  onNavClick={handleNavClick}
                />
                <NavSection
                  title={t('personal')}
                  items={personalNav}
                  isActive={isActive}
                  onNavClick={handleNavClick}
                />
              </>
            )}
          </nav>
        </div>

        {/* Calm Account & Portal Footer */}
        <div className="space-y-2.5 border-t pt-4" style={{ borderColor: 'var(--border-hairline)' }}>
          {bootstrap && (
            <div className="flex items-center gap-2.5 rounded-xl px-2 py-1.5">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
              >
                {actorInitial}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium leading-tight">
                  {bootstrap.actor.displayName}
                </div>
                <div className="truncate text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                  {ROLE_LABELS[bootstrap.actor.role] ?? bootstrap.actor.role}
                </div>
              </div>
            </div>
          )}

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
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="apple-toolbar no-print sticky top-0 z-30 flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* Mobile Brand Mark */}
            <Link href={isEmployeeOnly ? '/ess' : '/'} className="flex items-center gap-2 lg:hidden">
              <span
                className="flex h-8 w-8 items-center justify-center rounded-xl text-xs font-bold text-white"
                style={{ background: 'var(--accent-primary)' }}
              >
                Q
              </span>
              <span className="truncate text-sm font-semibold">
                {bootstrap?.enterprise.name ?? 'QHrm'}
              </span>
            </Link>

            {/* Legal Entity Selector — shown only when multiple companies exist */}
            {bootstrap && bootstrap.legalEntities.length > 1 ? (
              <div className="hidden items-center gap-2 sm:flex">
                <Building2 className="h-4 w-4 shrink-0" style={{ color: 'var(--ink-tertiary)' }} />
                <select
                  aria-label="Chọn đơn vị"
                  value={selectedEntityId}
                  onChange={(e) => setSelectedEntityId(e.target.value)}
                  className="min-h-[38px] rounded-xl px-3 py-1.5 text-sm font-medium outline-none"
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
                      {le.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="hidden items-center gap-2 lg:flex">
                <Building2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                <span className="text-sm font-medium" style={{ color: 'var(--ink-secondary)' }}>
                  {bootstrap?.legalEntities[0]?.name ?? bootstrap?.enterprise.name ?? 'QHrm'}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Mobile Quick Search Button */}
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="pressable flex h-10 w-10 items-center justify-center rounded-xl lg:hidden"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
              aria-label="Tìm nhanh"
            >
              <Search className="h-4 w-4" />
            </button>

            {authMode === 'local' && bootstrap && bootstrap.demoPersonas.length > 0 ? (
              <select
                aria-label="Đổi tài khoản thử nghiệm"
                value={actorEmail}
                onChange={(e) => {
                  setActorEmail(e.target.value);
                  toast.info(`Đã chuyển tài khoản sang ${e.target.value}`);
                }}
                className="min-h-[38px] max-w-[220px] rounded-xl px-3 py-1.5 text-xs font-medium outline-none"
                style={{
                  background: 'var(--surface-elevated)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--ink-primary)',
                }}
              >
                {bootstrap.demoPersonas.map((p) => (
                  <option key={p.email} value={p.email}>
                    {p.displayName} ({ROLE_LABELS[p.role] ?? p.role})
                  </option>
                ))}
              </select>
            ) : (
              bootstrap && (
                <button
                  type="button"
                  onClick={logout}
                  className="pressable inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                  style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
                  title="Đăng xuất"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Đăng xuất</span>
                </button>
              )
            )}

            <button
              type="button"
              onClick={() => setLocale(locale === 'vi' ? 'en' : 'vi')}
              className="pressable inline-flex min-h-[38px] items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
              aria-label="Đổi ngôn ngữ"
            >
              <Globe className="h-3.5 w-3.5" />
              {locale.toUpperCase()}
            </button>

            <button
              type="button"
              onClick={toggleDark}
              className="pressable flex h-10 w-10 items-center justify-center rounded-xl"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
              aria-label="Đổi giao diện Sáng / Tối"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="pb-mobile-nav mx-auto w-full max-w-6xl flex-1 px-4 pt-6 sm:px-7 sm:pt-7">
          {children}
        </main>
      </div>

      {/* Mobile iOS HIG Floating Translucent Bottom Tab Bar */}
      <nav
        aria-label="Điều hướng di động"
        className="apple-tabbar no-print fixed bottom-3 left-3 right-3 z-40 flex items-center justify-around rounded-2xl px-1.5 py-1.5 lg:hidden"
        style={{ paddingBottom: 'max(0.375rem, env(safe-area-inset-bottom, 0px))' }}
      >
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={(e) => handleNavClick(e, item.href, item.locked)}
              className="pressable flex min-h-[44px] min-w-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-medium"
              style={{
                background: active ? 'var(--accent-soft)' : 'transparent',
                color: active ? 'var(--accent-primary)' : 'var(--ink-secondary)',
              }}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />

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
          toast.success('Đã gửi yêu cầu cấp quyền tới quản trị viên.');
          await queryClient.invalidateQueries({ queryKey: ['iam-outbox'] });
        }}
      />
    </div>
  );
}

function NavSection({
  title,
  items,
  isActive,
  onNavClick,
}: {
  title: string;
  items: Array<{ href: string; label: string; icon: typeof Users; locked: boolean }>;
  isActive: (href: string) => boolean;
  onNavClick: (e: React.MouseEvent, href: string, locked: boolean) => void;
}) {
  return (
    <div className="space-y-1">
      <p className="px-3 pb-1 text-xs font-medium" style={{ color: 'var(--ink-tertiary)' }}>
        {title}
      </p>
      {items.map((item) => {
        const Icon = item.icon;
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={(e) => onNavClick(e, item.href, item.locked)}
            className="pressable flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-medium"
            style={{
              background: active ? 'var(--accent-soft)' : 'transparent',
              color: active ? 'var(--accent-primary)' : 'var(--ink-primary)',
            }}
          >
            <span className="flex items-center gap-2.5">
              <Icon className="h-4 w-4 shrink-0" />
              {item.label}
            </span>
            {item.locked && <Lock className="h-3.5 w-3.5 opacity-60" />}
          </Link>
        );
      })}
    </div>
  );
}
