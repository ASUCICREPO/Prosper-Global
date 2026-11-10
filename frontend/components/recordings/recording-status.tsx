'use client';

/**
 * Recording status indicators shared by the program and recording pages.
 */

import { Check, Loader2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { isDone, isProcessed, stageCopy } from '@/lib/constants/pipeline';
import type { Recording } from '@/types';

export function recordingProgress(recording: Recording): number {
  if (isDone(recording.status)) return 100;
  const stages = recording.stages ?? [];
  return stages.length ? (stages.filter((s) => s.status === 'complete').length / stages.length) * 100 : 0;
}

export function recordingStatusText(recording: Recording): string {
  if (recording.status === 'failed') {
    const failed = stageCopy(recording.stages.find((s) => s.status === 'failed')?.name);
    return `Failed at ${failed?.short.toLowerCase() ?? 'a step'}`;
  }
  if (isDone(recording.status)) return 'In program report';
  if (isProcessed(recording.status)) return 'Updating report…';
  const current = stageCopy(recording.stages.find((s) => s.status === 'in-progress')?.name);
  return `${current?.short ?? 'Processing'}…`;
}

export function RecordingStatusBadge({ recording }: { recording: Recording }) {
  const failed = recording.status === 'failed';
  const done = isDone(recording.status);
  return (
    <Badge variant={done ? 'success' : failed ? 'destructive' : 'default'}>
      {done ? <Check /> : failed ? <X /> : <Loader2 className="animate-spin" />}
      {recordingStatusText(recording)}
    </Badge>
  );
}

export function RecordingProgressBar({ recording, className }: { recording: Recording; className?: string }) {
  const failed = recording.status === 'failed';
  return (
    <Progress
      value={recordingProgress(recording)}
      tone={failed ? 'destructive' : isDone(recording.status) ? 'success' : 'default'}
      className={className}
      label={`${recording.fileName} progress`}
    />
  );
}
