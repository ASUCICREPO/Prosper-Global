'use client';

/**
 * ProcessSteps — the three-phase header (Upload → AI processing → Report ready)
 * shown across the flow so the user always knows where they are.
 */

import { UploadCloud, Cpu, FileText, Check, X, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type PhaseState = 'upcoming' | 'current' | 'done' | 'failed';

interface ProcessStepsProps {
  upload: PhaseState;
  processing: PhaseState;
  report: PhaseState;
  /** Optional caption under the processing phase (e.g. "42% · 1m 10s") */
  processingCaption?: string;
}

const PHASES: { key: keyof Omit<ProcessStepsProps, 'processingCaption'>; label: string; icon: LucideIcon }[] = [
  { key: 'upload', label: 'Upload audio', icon: UploadCloud },
  { key: 'processing', label: 'AI processing', icon: Cpu },
  { key: 'report', label: 'Report ready', icon: FileText },
];

const circle: Record<PhaseState, string> = {
  upcoming: 'border-border bg-card text-muted-foreground',
  current: 'border-primary bg-primary text-primary-foreground shadow-md shadow-primary/30',
  done: 'border-success bg-success text-success-foreground',
  failed: 'border-destructive bg-destructive text-destructive-foreground',
};

const label: Record<PhaseState, string> = {
  upcoming: 'text-muted-foreground',
  current: 'font-semibold text-primary',
  done: 'text-foreground',
  failed: 'font-semibold text-destructive',
};

export default function ProcessSteps(props: ProcessStepsProps) {
  return (
    <ol className="mb-6 flex items-start" aria-label="Recording progress" data-testid="process-steps">
      {PHASES.map(({ key, label: text, icon: Icon }, idx) => {
        const state = props[key];
        const next = PHASES[idx + 1];
        const connectorDone = state === 'done' && next && props[next.key] !== 'upcoming';
        return (
          <li key={key} className="flex flex-1 items-start last:flex-none" aria-current={state === 'current' ? 'step' : undefined}>
            <div className="flex w-24 flex-col items-center text-center sm:w-32">
              <span className={cn('flex size-10 items-center justify-center rounded-full border-2 transition-colors', circle[state])}>
                {state === 'done' ? (
                  <Check className="size-5" aria-hidden="true" />
                ) : state === 'failed' ? (
                  <X className="size-5" aria-hidden="true" />
                ) : (
                  <Icon className={cn('size-5', state === 'current' && key === 'processing' && 'animate-pulse')} aria-hidden="true" />
                )}
              </span>
              <span className={cn('mt-2 text-xs sm:text-sm', label[state])}>{text}</span>
              {key === 'processing' && props.processingCaption && (
                <span className="mt-0.5 text-[11px] text-muted-foreground">{props.processingCaption}</span>
              )}
            </div>
            {next && (
              <div className="mt-5 h-0.5 flex-1 rounded bg-border" aria-hidden="true">
                <div className={cn('h-full rounded bg-success transition-all duration-700', connectorDone ? 'w-full' : 'w-0')} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
