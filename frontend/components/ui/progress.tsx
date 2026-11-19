import * as React from 'react';
import { cn } from '@/lib/utils';

type Tone = 'default' | 'success' | 'destructive';

const toneClass: Record<Tone, string> = {
  default: 'bg-primary',
  success: 'bg-success',
  destructive: 'bg-destructive',
};

function Progress({
  value,
  tone = 'default',
  className,
  label = 'Progress',
}: {
  value: number;
  tone?: Tone;
  className?: string;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      data-slot="progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-track', className)}
    >
      <div className={cn('h-full rounded-full transition-all duration-700', toneClass[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

export { Progress };
