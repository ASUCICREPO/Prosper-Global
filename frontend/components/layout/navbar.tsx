'use client';

/**
 * Navbar — the Figma "App header": logo, primary nav and the signed-in user chip
 * (opens a small menu with the email and Sign out). 60px tall, content 1136px wide.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut, Menu, X } from 'lucide-react';
import { LogoLockup } from '@/components/layout/logo';
import { useAuth } from '@/contexts/auth-context';
import { cn } from '@/lib/utils';

export const NAV_ITEMS = [
  { name: 'programs', label: 'Programs', href: '/programs', match: ['/programs', '/recordings'] },
  { name: 'upload', label: 'Upload recordings', href: '/upload', match: ['/upload'] },
  { name: 'reports', label: 'Reports', href: '/reports', match: ['/reports'] },
] as const;

function initials(name: string): string {
  const parts = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

function UserChip() {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!user) return null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        data-testid="navbar-user"
        className="flex h-10 items-center gap-2 rounded-full pr-3 pl-1 outline-none hover:bg-subtle focus-visible:ring-[3px] focus-visible:ring-ring/30"
      >
        <span className="flex size-8 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-dark">
          {initials(user.displayName)}
        </span>
        <span className="hidden text-sm font-medium sm:inline">{user.displayName}</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-2 w-60 rounded-md border bg-card p-1.5 shadow-lg">
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-semibold">{user.displayName}</p>
            {user.email && <p className="truncate text-xs text-muted-foreground">{user.email}</p>}
          </div>
          <div className="my-1 h-px bg-divider" />
          <button
            type="button"
            role="menuitem"
            onClick={signOut}
            data-testid="sign-out-btn"
            className="flex w-full items-center gap-2 rounded-sm px-2.5 py-2 text-sm hover:bg-subtle"
          >
            <LogOut className="size-4 text-muted-foreground" aria-hidden="true" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export default function Navbar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => setMobileOpen(false), [pathname]);

  const links = (className: string) =>
    NAV_ITEMS.map(({ name, label, href, match }) => {
      const active = match.some((prefix) => pathname.startsWith(prefix));
      return (
        <Link
          key={name}
          href={href}
          data-testid={`nav-${name}`}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex h-[38px] items-center rounded-sm px-3 text-sm whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30',
            active ? 'bg-brand-soft font-semibold text-brand-dark' : 'font-medium text-muted-foreground hover:bg-subtle hover:text-foreground',
            className,
          )}
        >
          {label}
        </Link>
      );
    });

  return (
    <header data-testid="navbar" className="sticky top-[env(safe-area-inset-top,0px)] z-30 border-b bg-card">
      <div className="mx-auto flex h-[60px] max-w-[1168px] items-center gap-8 px-4">
        <Link href="/programs" className="rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30" aria-label="ACoRN home">
          <LogoLockup />
        </Link>
        <nav aria-label="Main navigation" className="hidden flex-1 gap-1 md:flex">
          {links('')}
        </nav>
        <div className="ml-auto flex items-center gap-2 md:ml-0">
          <UserChip />
          <button
            type="button"
            className="flex size-10 items-center justify-center rounded-sm hover:bg-subtle md:hidden"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            data-testid="menu-toggle"
            onClick={() => setMobileOpen((o) => !o)}
          >
            {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>
      {mobileOpen && (
        <nav aria-label="Mobile navigation" className="flex flex-col gap-1 border-t px-4 py-2 md:hidden">
          {links('')}
        </nav>
      )}
    </header>
  );
}
