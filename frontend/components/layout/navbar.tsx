'use client';

/**
 * Navbar — top bar with the ACoRN mark, current user and mobile menu toggle.
 */

import Link from 'next/link';
import { Menu, LogOut, Sprout } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/auth-context';

export default function Navbar({ onMenuToggle }: { onMenuToggle: () => void }) {
  const { user, signOut } = useAuth();

  return (
    <header
      data-testid="navbar"
      className="fixed inset-x-0 top-0 z-30 flex h-16 items-center justify-between border-b bg-card/90 px-4 backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          data-testid="menu-toggle"
          aria-label="Toggle navigation menu"
          onClick={onMenuToggle}
          className="lg:hidden"
        >
          <Menu className="size-5" />
        </Button>
        <Link href="/programs" className="flex items-center gap-2 rounded-md px-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Sprout className="size-4.5" aria-hidden="true" />
          </span>
          <span className="text-lg font-bold tracking-tight">ACoRN</span>
        </Link>
      </div>

      <div className="flex items-center gap-3">
        {user && (
          <span className="hidden text-right leading-tight sm:block" data-testid="navbar-user">
            <span className="block text-sm font-medium">{user.displayName}</span>
            {user.email && user.email !== user.displayName && <span className="block text-xs text-muted-foreground">{user.email}</span>}
          </span>
        )}
        <Button variant="ghost" size="icon" data-testid="sign-out-btn" aria-label="Sign out" onClick={signOut}>
          <LogOut className="size-4.5" />
        </Button>
      </div>
    </header>
  );
}
