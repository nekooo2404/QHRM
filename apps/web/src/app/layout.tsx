import type { Metadata } from 'next';
import './globals.css';
import { WorkspaceProvider } from '@/components/WorkspaceProvider';
import { WorkspaceShell } from '@/components/WorkspaceShell';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'https://hrm.qtsgroup.vn'),
  title: 'QHrm — Multi-Tenant Enterprise HRM',
  description:
    'Hệ thống Quản trị Nhân sự Đa Pháp nhân tích hợp Enterprise SSO & Chuẩn Luật Lao động Việt Nam',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" suppressHydrationWarning>
      <body>
        <WorkspaceProvider>
          <WorkspaceShell>{children}</WorkspaceShell>
        </WorkspaceProvider>
      </body>
    </html>
  );
}
