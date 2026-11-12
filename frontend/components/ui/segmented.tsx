'use client';

import { cn } from '@/lib/utils';

/** Figma "Tabs": dark selected tab, muted others (e.g. Report | Transcript, Audio files | Reports). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; count?: number }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={cn('inline-flex flex-wrap gap-1', className)}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex h-10 items-center gap-1.5 rounded-sm px-3.5 text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30',
              active ? 'bg-foreground font-semibold text-card' : 'font-medium text-muted-foreground hover:bg-subtle hover:text-foreground',
            )}
          >
            {opt.label}
            {opt.count !== undefined && (
              <span className={cn('rounded-full px-1.5 text-xs', active ? 'bg-card/15 text-card' : 'bg-muted text-neutral-text')}>{opt.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
