'use client';

/**
 * Recording status indicators shared by the program and recording pages:
 * Figma "Pill" (status) and "Pipeline dots" (Transcribe · Translate · Anonymize · Report).
 */

import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { FILE_STEPS, isDone, isProcessed, stageCopy } from '@/lib/constants/pipeline';
import { cn } from '@/lib/utils';
import type { PipelineStage, Recording } from '@/types';

export function recordingProgress(recording: Recording): number {
  if (isDone(recording.status)) return 100;
  const stages = recording.stages ?? [];
  return stages.length ? (stages.filter((s) => s.status === 'complete').length / stages.length) * 100 : 0;
}

/** A recording whose pipeline normally starts within seconds of upload. */
const START_GRACE_MS = 3 * 60_000;

/** Uploaded but processing never started (e.g. the browser lost the reply). */
export function isNotStarted(recording: Recording): boolean {
  return recording.status === 'uploaded' && Date.now() - new Date(recording.createdAt).getTime() > START_GRACE_MS;
}

/** Processed but no needs found — Figma "Little detail". */
export function hasLittleDetail(recording: Recording): boolean {
  return isProcessed(recording.status) && recording.needCount === 0;
}

export function recordingStatusText(recording: Recording): string {
  if (recording.status === 'failed') {
    const failed = stageCopy(recording.stages.find((s) => s.status === 'failed')?.name);
    return `Failed at ${failed?.title.toLowerCase() ?? 'a step'}`;
  }
  if (isNotStarted(recording)) return 'Not started';
  if (hasLittleDetail(recording)) return 'Little detail · view';
  if (isProcessed(recording.status)) return 'View transcript';
  const current = stageCopy(recording.stages.find((s) => s.status === 'in-progress')?.name);
  return `${current?.short ?? 'Processing'}…`;
}

export function RecordingStatusBadge({ recording, className }: { recording: Recording; className?: string }) {
  const variant =
    recording.status === 'failed'
      ? 'destructive'
      : hasLittleDetail(recording) || isNotStarted(recording)
        ? 'warning'
        : isProcessed(recording.status)
          ? 'success'
          : 'default';
  return (
    <Badge variant={variant} className={className}>
      {recordingStatusText(recording)}
    </Badge>
  );
}

const dotTone: Record<PipelineStage['status'], string> = {
  complete: 'bg-primary',
  'in-progress': 'bg-[#9fb6ae] animate-pulse',
  failed: 'bg-destructive',
  pending: 'bg-track',
};

/** Four 28×6 dots: Transcribe · Translate · Anonymize · Report. */
export function PipelineDots({ recording, className }: { recording: Recording; className?: string }) {
  const byName = new Map((recording.stages ?? []).map((s) => [s.name, s.status]));
  return (
    <div className={cn('flex gap-1', className)} role="img" aria-label={recordingStatusText(recording)}>
      {FILE_STEPS.map((step) => {
        const status = byName.get(step.stage) ?? 'pending';
        return <span key={step.stage} title={`${step.title}: ${status}`} className={cn('h-1.5 w-7 rounded-full', dotTone[status])} />;
      })}
    </div>
  );
}

export function RecordingProgressBar({ recording, className }: { recording: Recording; className?: string }) {
  return <Progress value={recordingProgress(recording)} tone={recording.status === 'failed' ? 'destructive' : 'default'} className={className} label={`${recording.fileName} progress`} />;
}
