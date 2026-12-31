'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { Toaster, toast } from 'sonner';
import type {
  EntitlementSnapshot,
  GuidedAccessRequestError,
  RequestContextActor,
} from '@qhrm/shared';
import { apiRequest, GuidedAccessException, type ApiContextHeaders } from '@/lib/api';
import viMessages from '../../messages/vi.json';
import enMessages from '../../messages/en.json';

export type AppLocale = 'vi' | 'en';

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
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const MESSAGES: Record<AppLocale, typeof viMessages> = {
  vi: viMessages,
  en: enMessages,
};

function WorkspaceStateBridge({ children }: { children: ReactNode }) {
  const [actorEmail, setActorEmailState] = useState('owner@qtsgroup.vn');
  const [selectedEntityId, setSelectedEntityId] = useState<string>('ALL');
  const [dark, setDark] = useState(false);
  const [locale, setLocaleState] = useState<AppLocale>('vi');
  const [guidedError, setGuidedError] = useState<GuidedAccessRequestError | null>(null);

  useEffect(() => {
    const savedLocale = window.localStorage.getItem('qhrm_locale');
    if (savedLocale === 'en' || savedLocale === 'vi') setLocaleState(savedLocale);
    const savedEmail = window.localStorage.getItem('qhrm_demo_email');
    if (savedEmail) setActorEmailState(savedEmail);
    const savedDark = window.localStorage.getItem('qhrm_dark');
    if (savedDark === '1') setDark(true);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    window.localStorage.setItem('qhrm_dark', dark ? '1' : '0');
  }, [dark]);

  const setActorEmail = useCallback((email: string) => {
    setActorEmailState(email);
    setSelectedEntityId('ALL');
    window.localStorage.setItem('qhrm_demo_email', email);
  }, []);

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    window.localStorage.setItem('qhrm_locale', next);
    document.documentElement.lang = next;
  }, []);

  const toggleDark = useCallback(() => setDark((d) => !d), []);

  const apiCtx = useMemo<ApiContextHeaders>(
    () => ({
      actorEmail,
      legalEntityId: selectedEntityId,
    }),
    [actorEmail, selectedEntityId],
  );

  const handleApiError = useCallback((err: unknown) => {
    if (err instanceof GuidedAccessException) {
      setGuidedError(err.guided);
      return;
    }
    const msg = err instanceof Error ? err.message : 'Đã xảy ra lỗi kết nối API';
    toast.error(msg);
  }, []);

  const { data: bootstrap, isLoading: bootstrapLoading } = useQuery({
    queryKey: ['bootstrap', actorEmail, selectedEntityId],
    queryFn: () => apiRequest<BootstrapData>('/api/v1/iam/bootstrap', apiCtx),
  });

  const value = useMemo<WorkspaceContextValue>(
    () => ({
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
      bootstrapLoading,
      guidedError,
      setGuidedError,
      handleApiError,
    }),
    [
      actorEmail,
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
