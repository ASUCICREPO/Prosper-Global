import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Serif } from 'next/font/google';
import { Toaster } from 'sonner';
import './globals.css';

import AuthProvider from '@/components/auth/auth-provider';
import MainLayout from '@/components/layout/main-layout';
import { ErrorBoundary } from '@/components/shared/error-boundary';

// Figma typography: IBM Plex Sans (UI), Plex Mono (file names, counts), Plex Serif (quotes, report titles)
const plexSans = IBM_Plex_Sans({ variable: '--font-plex-sans', subsets: ['latin'], weight: ['400', '500', '600', '700'] });
const plexMono = IBM_Plex_Mono({ variable: '--font-plex-mono', subsets: ['latin'], weight: ['400', '500'] });
const plexSerif = IBM_Plex_Serif({ variable: '--font-plex-serif', subsets: ['latin'], weight: ['400', '600'] });

export const metadata: Metadata = {
  title: 'ACoRN',
  description: 'Automated Community-based Rapid Needs assessment pipeline',
  icons: { icon: '/acorn-logo.svg' },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${plexSans.variable} ${plexMono.variable} ${plexSerif.variable}`}>
        <AuthProvider>
          <MainLayout>
            <ErrorBoundary>{children}</ErrorBoundary>
          </MainLayout>
        </AuthProvider>
        <Toaster closeButton position="top-right" toastOptions={{ style: { fontFamily: 'var(--font-plex-sans)' } }} />
      </body>
    </html>
  );
}
