'use client';

/**
 * MainLayout — Figma app shell: 60px header, content centered at 1136px.
 */

import type { ReactNode } from 'react';
import Navbar from '@/components/layout/navbar';

export default function MainLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="mx-auto max-w-[1168px] px-4 pt-8 pb-16">{children}</main>
    </div>
  );
}
