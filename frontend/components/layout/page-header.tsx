import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface Crumb {
  label: string;
  href?: string;
}

/** Figma "Breadcrumbs": back button above a crumb trail (last crumb is the current page). */
export function Breadcrumbs({ back, crumbs }: { back?: { label: string; href: string }; crumbs: Crumb[] }) {
  return (
    <div className="mb-6">
      {back && (
        <Link
          href={back.href}
          className="mb-4 inline-flex h-9 items-center gap-2 rounded-md border border-input bg-card px-3 text-[13px] font-medium hover:bg-subtle"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> {back.label}
        </Link>
      )}
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-1.5 text-[13px]">
          {crumbs.map((c, i) => (
            <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1.5">
              {i > 0 && <span className="text-muted-foreground" aria-hidden="true">/</span>}
              {c.href ? (
                <Link href={c.href} className="truncate text-primary hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span className="truncate text-foreground" aria-current="page">
                  {c.label}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}

/** Figma page title row: Display heading + description on the left, actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-6 flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0 max-w-2xl">
        <h1 className="text-[28px] leading-[1.3] font-semibold">{title}</h1>
        {description && <div className="mt-1.5 text-sm text-muted-foreground">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}
