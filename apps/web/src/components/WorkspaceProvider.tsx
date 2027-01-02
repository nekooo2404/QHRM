'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { Toaster, toast } from 'sonner';
import type {
  EntitlementSnapshot,
  GuidedAccessRequestError,
  RequestContextActor,
} from '@qhrm/shared';
import {
  apiRequest,
  GuidedAccessException,
  UnauthorizedSessionException,
  type ApiContextHeaders,
} from '@/lib/api';
import viMessages from '../../messages/vi.json';
import enMessages from '../../messages/en.json';

export type AppLocale = 'vi' | 'en';

export interface AuthSessionState {
  authMode: 'oidc' | 'local';
  authenticated: boolean;
  user: {
    email: string;
    displayName: string;
    tenantSlug: string | null;
    expiresAt: string;
  } | null;
}

export interface BootstrapData {
  ssoMode: string;
  ssoWorkspaceHubUrl: string;
  actor: RequestContextActor;
  enterprise: { id: string; slug: string; name: string };
  legalEntities: Array<{ id: string; code: string; name: string; taxCode: string; regionCode: string }>;
  entitlement: EntitlementSnapshot;
  demoPersonas: Array<{
    email: string;
    displayName: string;
    role: string;
    enterpriseId: string;
    enterpriseName: string;
  }>;
}

interface WorkspaceContextValue {
  authMode: 'oidc' | 'local';
  authenticated: boolean;
  sessionLoading: boolean;
  actorEmail: string;
  setActorEmail: (email: string) => void;
  selectedEntityId: string;
  setSelectedEntityId: (entityId: string) => void;
  dark: boolean;
  toggleDark: () => void;
  locale: AppLocale;
  setLocale: (locale: AppLocale) => void;
  apiCtx: ApiContextHeaders;
  bootstrap: BootstrapData | undefined;
  bootstrapLoading: boolean;
  guidedError: GuidedAccessRequestError | null;
  setGuidedError: (err: GuidedAccessRequestError | null) => void;
  handleApiError: (err: unknown) => void;
  logout: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const MESSAGES: Record<AppLocale, typeof viMessages> = {
  vi: viMessages,
  en: enMessages,
};

function WorkspaceStateBridge({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [actorEmail, setActorEmailState] = useState('owner@qtsgroup.vn');
  const [selectedEntityId, setSelectedEntityId] = useState<string>('ALL');
  const [dark, setDark] = useState(false);
  const [locale, setLocaleState] = useState<AppLocale>('vi');
  const [guidedError, setGuidedError] = useState<GuidedAccessRequestError | null>(null);

  const { data: sessionState, isLoading: sessionLoading } = useQuery<AuthSessionState>({
    queryKey: ['auth-session'],
    queryFn: async () => {
      const res = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
      return (await res.json()) as AuthSessionState;
    },
    staleTime: 60_000,
  });

  const authMode: 'oidc' | 'local' = sessionState?.authMode ?? 'oidc';
  const authenticated = sessionState?.authenticated ?? false;
  const queryClient = useQueryClient();
  const darkReadyRef = useRef(false);

  useEffect(() => {
    const savedLocale = window.localStorage.getItem('qhrm_locale');
    if (savedLocale === 'en' || savedLocale === 'vi') {
      setLocaleState(savedLocale);
      document.documentElement.lang = savedLocale;
    }
    const savedDark = window.localStorage.getItem('qhrm_dark');
    if (savedDark === '1') {
      setDark(true);
      document.documentElement.classList.add('dark');
    }
    darkReadyRef.current = true;
    if (authMode === 'local') {
      const savedEmail = window.localStorage.getItem('qhrm_demo_email');
      if (savedEmail) setActorEmailState(savedEmail);
    }
  }, [authMode]);

  useEffect(() => {
    if (!darkReadyRef.current) return;
    document.documentElement.classList.toggle('dark', dark);
    window.localStorage.setItem('qhrm_dark', dark ? '1' : '0');
  }, [dark]);

  // In production / OIDC mode, redirect unauthenticated visitors straight to /login
  useEffect(() => {
    if (!sessionLoading && authMode === 'oidc' && !authenticated && pathname !== '/login') {
      router.replace(`/login?returnTo=${encodeURIComponent(pathname || '/')}`);
    }
  }, [sessionLoading, authMode, authenticated, pathname, router]);

  const setActorEmail = useCallback(
    (email: string) => {
      if (authMode !== 'local') return;
      setActorEmailState(email);
      setSelectedEntityId('ALL');
      window.localStorage.setItem('qhrm_demo_email', email);
    },
    [authMode],
  );

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    window.localStorage.setItem('qhrm_locale', next);
    document.documentElement.lang = next;
  }, []);

  const toggleDark = useCallback(() => setDark((d) => !d), []);

  const logout = useCallback(async () => {
    const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    const json = (await res.json().catch(() => ({}))) as { endSessionUrl?: string | null };
    queryClient.clear();
    if (json.endSessionUrl) {
      window.location.href = json.endSessionUrl;
      return;
    }
    router.replace('/login');
  }, [queryClient, router]);

  const effectiveEmail = authMode === 'oidc' ? (sessionState?.user?.email ?? '') : actorEmail;

  const apiCtx = useMemo<ApiContextHeaders>(
    () => ({
      authMode,
      ...(authMode === 'local' ? { actorEmail: effectiveEmail } : {}),
      legalEntityId: selectedEntityId,
    }),
    [authMode, effectiveEmail, selectedEntityId],
  );

  const handleApiError = useCallback(
    (err: unknown) => {
      if (err instanceof UnauthorizedSessionException) {
        if (authMode === 'oidc') {
          router.replace(`/login?returnTo=${encodeURIComponent(pathname || '/')}`);
        } else {
          toast.error(err.message);
        }
        return;
      }
      if (err instanceof GuidedAccessException) {
        setGuidedError(err.guided);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Đã xảy ra lỗi kết nối API';
      toast.error(msg);
    },
    [authMode, pathname, router],
  );

  const shouldFetchBootstrap =
    !sessionLoading && authenticated && pathname !== '/login';

  const { data: bootstrap, isLoading: bootstrapLoading } = useQuery({
    queryKey: ['bootstrap', authMode, effectiveEmail, selectedEntityId],
    enabled: shouldFetchBootstrap,
    queryFn: () => apiRequest<BootstrapData>('/api/v1/iam/bootstrap', apiCtx),
  });

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      authMode,
      authenticated,
      sessionLoading,
      actorEmail: effectiveEmail,
      setActorEmail,
      selectedEntityId,
      setSelectedEntityId,
      dark,
      toggleDark,
      locale,
      setLocale,
      apiCtx,
      bootstrap,
      bootstrapLoading,
      guidedError,
      setGuidedError,
      handleApiError,
      logout,
    }),
    [
      authMode,
      authenticated,
      sessionLoading,
      effectiveEmail,
      setActorEmail,
      selectedEntityId,
      dark,
      toggleDark,
      locale,
      setLocale,
      apiCtx,
      bootstrap,
      bootstrapLoading,
      guidedError,
      handleApiError,
      logout,
    ],
  );

  return (
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Ho_Chi_Minh">
      <WorkspaceContext.Provider value={value}>
        {children}
        <Toaster
          richColors
          position="top-right"
          theme={dark ? 'dark' : 'light'}
          closeButton
        />
      </WorkspaceContext.Provider>
    </NextIntlClientProvider>
  );
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 20_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <WorkspaceStateBridge>{children}</WorkspaceStateBridge>
    </QueryClientProvider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
