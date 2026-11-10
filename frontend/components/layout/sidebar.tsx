'use client';

/**
 * Sidebar — main navigation.
 * Desktop: fixed left column. Mobile: overlay drawer.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { UploadCloud, FolderOpen, FileText, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { name: 'programs', label: 'Programs', href: '/programs', icon: FolderOpen, match: ['/programs', '/recordings'] },
  { name: 'upload', label: 'Upload recordings', href: '/upload', icon: UploadCloud, match: ['/upload'] },
  { name: 'reports', label: 'Reports', href: '/reports', icon: FileText, match: ['/reports'] },
] as const;

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function Sidebar({ isOpen, onClose }: SidebarProps) {
  const pathname = usePathname();

  const nav = (
    <nav aria-label="Main navigation" className="flex flex-col gap-1 p-3">
      {NAV_ITEMS.map(({ name, label, href, icon: Icon, match }) => {
        const isActive = match.some((prefix) => pathname.startsWith(prefix));
        return (
          <Link
            key={name}
            href={href}
            data-testid={`nav-${name}`}
            onClick={onClose}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'flex h-10 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              isActive
                ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                : 'text-sidebar-foreground hover:bg-muted',
            )}
          >
            <Icon className="size-4.5 shrink-0" aria-hidden="true" />
            {label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <>
      <aside data-testid="sidebar" className="fixed top-16 left-0 z-20 hidden h-[calc(100vh-4rem)] w-64 border-r bg-sidebar lg:block">
        {nav}
      </aside>

      {isOpen && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={onClose} aria-hidden="true" />}

      <aside
        aria-label="Mobile navigation"
        className={cn(
          'fixed top-0 left-0 z-50 h-full w-64 bg-sidebar shadow-xl transition-transform lg:hidden',
          isOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center justify-between border-b px-4">
          <span className="text-lg font-bold text-primary">ACoRN</span>
          <Button variant="ghost" size="icon" aria-label="Close navigation menu" data-testid="sidebar-close-btn" onClick={onClose}>
            <X className="size-5" />
          </Button>
        </div>
        {nav}
      </aside>
    </>
  );
}
