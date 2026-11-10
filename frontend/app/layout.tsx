import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { Toaster } from 'sonner';
import './globals.css';

import AuthProvider from '@/components/auth/auth-provider';
import MainLayout from '@/components/layout/main-layout';
import { ErrorBoundary } from '@/components/shared/error-boundary';

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] });
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'ACoRN',
  description: 'Automated Community-based Rapid Needs assessment pipeline',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        <AuthProvider>
          <MainLayout>
            <ErrorBoundary>{children}</ErrorBoundary>
          </MainLayout>
        </AuthProvider>
        <Toaster richColors closeButton position="top-right" />
      </body>
    </html>
  );
}
