'use client';

/**
 * Navbar
 *
 * Horizontal top bar with:
 * - ACoRN title/logo
 * - Current user email
 * - Sign-out button (min 44×44 px)
 * - Mobile hamburger menu button
 */

import { FiMenu, FiLogOut } from 'react-icons/fi';
import { useAuth } from '@/contexts/auth-context';

interface NavbarProps {
  onMenuToggle: () => void;
}

export default function Navbar({ onMenuToggle }: NavbarProps) {
  const { user, signOut } = useAuth();

  return (
    <header
      data-testid="navbar"
      className="fixed top-0 right-0 left-0 z-30 flex h-16 items-center justify-between border-b border-neutral-200 bg-white px-4 dark:border-neutral-700 dark:bg-neutral-800 lg:pl-64"
    >
      {/* Left section: hamburger + title */}
      <div className="flex items-center gap-3">
        <button
          data-testid="menu-toggle"
          type="button"
          aria-label="Toggle navigation menu"
          onClick={onMenuToggle}
          className="flex h-11 w-11 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-700 lg:hidden"
        >
          <FiMenu className="h-6 w-6" />
        </button>
        <span className="text-xl font-bold text-primary">ACoRN</span>
      </div>

      {/* Right section: user info + sign out */}
      <div className="flex items-center gap-4">
        {user && (
          <span className="hidden text-sm text-neutral-600 dark:text-neutral-300 sm:inline">
            {user.email ?? user.username}
          </span>
        )}
        <button
          data-testid="sign-out-btn"
          type="button"
          aria-label="Sign out"
          onClick={signOut}
          className="flex h-11 w-11 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-700"
        >
          <FiLogOut className="h-5 w-5" />
        </button>
      </div>
    </header>
  );
}
