import type { Metadata } from 'next';
import { Be_Vietnam_Pro } from 'next/font/google';
import './globals.css';
import { WorkspaceProvider } from '@/components/WorkspaceProvider';
import { WorkspaceShell } from '@/components/WorkspaceShell';

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-be-vietnam',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'https://hrm.qtsgroup.vn'),
  title: 'QHRM — Quản trị Nhân sự & Tiền lương Doanh nghiệp',
  description:
    'Hệ thống Quản trị Nhân sự, Chấm công và Tiền lương chuẩn Doanh nghiệp Việt Nam.',
  icons: {
    icon: [
      { url: '/qts-logo.png?v=4', type: 'image/png' },
      { url: '/favicon.ico?v=4', sizes: 'any' },
    ],
    shortcut: '/favicon.ico?v=4',
    apple: '/qts-logo.png?v=4',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={beVietnamPro.variable} suppressHydrationWarning>
      <body>
        <WorkspaceProvider>
          <WorkspaceShell>{children}</WorkspaceShell>
        </WorkspaceProvider>
      </body>
    </html>
  );
}
