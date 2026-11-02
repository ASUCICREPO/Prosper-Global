'use client';

/**
 * StageBadge
 *
 * Renders a single pipeline stage indicator with visual states:
 * pending (gray), in-progress (blue + spinner), complete (green), failed (red).
 */

import { FiClock, FiCheck, FiX, FiLoader } from 'react-icons/fi';
import type { PipelineStage } from '@/types';

interface StageBadgeProps {
  stage: PipelineStage;
}

const STATUS_STYLES: Record<
  PipelineStage['status'],
  { bg: string; text: string; icon: React.ReactNode }
> = {
  pending: {
    bg: 'bg-neutral-100 dark:bg-neutral-700',
    text: 'text-neutral-500 dark:text-neutral-400',
    icon: <FiClock className="h-4 w-4" aria-hidden="true" />,
  },
  'in-progress': {
    bg: 'bg-blue-50 dark:bg-blue-900/30',
    text: 'text-primary',
    icon: <FiLoader className="h-4 w-4 animate-spin" aria-hidden="true" />,
  },
  complete: {
    bg: 'bg-green-50 dark:bg-green-900/30',
    text: 'text-success',
    icon: <FiCheck className="h-4 w-4" aria-hidden="true" />,
  },
  failed: {
    bg: 'bg-red-50 dark:bg-red-900/30',
    text: 'text-error',
    icon: <FiX className="h-4 w-4" aria-hidden="true" />,
  },
};

export default function StageBadge({ stage }: StageBadgeProps) {
  const style = STATUS_STYLES[stage.status];
  const slug = stage.name.toLowerCase().replace(/\s+/g, '-');

  return (
    <div
      data-testid={`stage-badge-${slug}`}
      className={`flex flex-col items-center gap-1 rounded-lg px-3 py-2 ${style.bg}`}
      role="status"
      aria-label={`${stage.name}: ${stage.status}`}
    >
      <div className={`flex items-center gap-1.5 ${style.text}`}>
        {style.icon}
        <span className="text-xs font-semibold whitespace-nowrap">{stage.name}</span>
      </div>
      <span className={`text-[10px] capitalize ${style.text}`}>{stage.status}</span>
    </div>
  );
}
