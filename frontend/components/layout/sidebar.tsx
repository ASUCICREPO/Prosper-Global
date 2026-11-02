'use client';

/**
 * Sidebar
 *
 * Vertical nav with links to Dashboard, Upload, Pipeline, Reports.
 * Desktop: fixed left column (256 px).
 * Mobile: overlay drawer toggled via props.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { FiHome, FiUpload, FiActivity, FiFileText, FiX } from 'react-icons/fi';

const NAV_ITEMS = [
  { name: 'dashboard', label: 'Dashboard', href: '/', icon: FiHome },
  { name: 'upload', label: 'Upload', href: '/upload', icon: FiUpload },
  { name: 'pipeline', label: 'Pipeline', href: '/pipeline', icon: FiActivity },
  { name: 'reports', label: 'Reports', href: '/reports', icon: FiFileText },
] as const;

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function Sidebar({ isOpen, onClose }: SidebarProps) {
  const pathname = usePathname();

  const navContent = (
    <nav aria-label="Main navigation" className="flex flex-col gap-1 p-4">
      {NAV_ITEMS.map(({ name, label, href, icon: Icon }) => {
        const isActive =
          href === '/' ? pathname === '/' : pathname.startsWith(href);

        return (
          <Link
            key={name}
            href={href}
            data-testid={`nav-${name}`}
            onClick={onClose}
            className={`flex h-11 min-h-[44px] items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors ${
              isActive
                ? 'bg-primary/10 text-primary'
                : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-700'
            }`}
          >
            <Icon className="h-5 w-5 shrink-0" />
            {label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Desktop sidebar — always visible at lg+ */}
      <aside
        data-testid="sidebar"
        className="fixed top-16 left-0 z-20 hidden h-[calc(100vh-4rem)] w-64 border-r border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-800 lg:block"
      >
        {navContent}
      </aside>

      {/* Mobile overlay backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      {/* Mobile drawer */}
      <aside
        className={`fixed top-0 left-0 z-50 h-full w-64 transform bg-white transition-transform dark:bg-neutral-800 lg:hidden ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Mobile navigation"
      >
        {/* Drawer header with close button */}
        <div className="flex h-16 items-center justify-between border-b border-neutral-200 px-4 dark:border-neutral-700">
          <span className="text-xl font-bold text-primary">ACoRN</span>
          <button
            type="button"
            aria-label="Close navigation menu"
            data-testid="sidebar-close-btn"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-700"
          >
            <FiX className="h-6 w-6" />
          </button>
        </div>
        {navContent}
      </aside>
    </>
  );
}
