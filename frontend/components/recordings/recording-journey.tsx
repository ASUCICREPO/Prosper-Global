'use client';

/**
 * RecordingJourney — follows one recording: upload → AI processing → included in
 * the program report. Shows the redacted transcript once available.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Clock, Eye, FolderOpen, Loader2, SearchX, UploadCloud, X } from 'lucide-react';
import ProcessSteps, { type PhaseState } from '@/components/process/process-steps';
import { RecordingStatusBadge, recordingProgress } from '@/components/recordings/recording-status';
import RedactedTranscript from '@/components/recordings/redacted-transcript';
import { latestPerScope, reportHref } from '@/components/reports/report-versions-table';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { useRecording } from '@/hooks/use-programs';
import { useProgramReports } from '@/hooks/use-reports';
import { PIPELINE_STAGES, isDone, isProcessed, isTerminal, languageLabel, stageCopy } from '@/lib/constants/pipeline';
import { cn, formatDateTime, formatElapsed } from '@/lib/utils';
import type { PipelineStage, Recording } from '@/types';

function normaliseStages(recording?: Recording): PipelineStage[] {
  const byName = new Map((recording?.stages ?? []).map((s) => [s.name, s]));
  return PIPELINE_STAGES.map((name) => byName.get(name) ?? { name, status: 'pending' as const });
}

const dotClass: Record<PipelineStage['status'], string> = {
  complete: 'bg-success text-success-foreground',
  'in-progress': 'bg-primary text-primary-foreground ring-4 ring-primary/20',
  failed: 'bg-destructive text-destructive-foreground',
  pending: 'bg-muted text-muted-foreground',
};

function StageRow({ stage, isLast }: { stage: PipelineStage; isLast: boolean }) {
  const copy = stageCopy(stage.name);
  const Icon = { complete: Check, 'in-progress': Loader2, failed: X, pending: Clock }[stage.status];
  const subtitle = {
    complete: copy?.done ?? 'Done',
    'in-progress': copy?.running ?? 'Working…',
    failed: 'This step failed',
    pending: 'Waiting',
  }[stage.status];
  return (
    <li className="relative flex gap-4 pb-5 last:pb-0" data-testid={`journey-stage-${stage.name.toLowerCase()}`}>
      {!isLast && (
        <span
          className={cn('absolute top-8 left-[15px] h-[calc(100%-2rem)] w-0.5', stage.status === 'complete' ? 'bg-success/50' : 'bg-border')}
          aria-hidden="true"
        />
      )}
      <span className={cn('relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full', dotClass[stage.status])} aria-hidden="true">
        <Icon className={cn('size-4', stage.status === 'in-progress' && 'animate-spin')} />
      </span>
      <div className="pt-1">
        <p className={cn('text-sm font-medium', stage.status === 'pending' && 'text-muted-foreground')}>{copy?.title ?? stage.name}</p>
        <p
          className={cn(
            'text-xs',
            stage.status === 'failed' ? 'text-destructive' : stage.status === 'in-progress' ? 'text-primary' : 'text-muted-foreground',
          )}
        >
          {subtitle}
        </p>
      </div>
    </li>
  );
}

function LatestReportButton({ programId }: { programId: string }) {
  const { reports } = useProgramReports(programId);
  const latestIds = latestPerScope(reports);
  const latest = reports.find((r) => r.scope === 'program' && latestIds.has(r.id));
  if (!latest) return null;
  return (
    <Button asChild data-testid="journey-view-report">
      <Link href={reportHref(latest)}>
        <Eye /> View program report (v{latest.version})
      </Link>
    </Button>
  );
}

export default function RecordingJourney({ recordingId }: { recordingId: string }) {
  const { data: recording, isLoading, error, notFound } = useRecording(recordingId);
  const [, forceTick] = useState(0);

  const status = recording?.status;
  const done = isDone(status);
  const failed = status === 'failed';
  const running = !!recording && !isTerminal(status);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => forceTick((n) => n + 1), 1_000);
    return () => clearInterval(timer);
  }, [running]);

  if (notFound) {
    return (
      <EmptyState
        icon={SearchX}
        title="We couldn't find this recording"
        action={
          <Button asChild>
            <Link href="/programs">Go to programs</Link>
          </Button>
        }
      />
    );
  }

  if (isLoading || !recording) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-32" />
        <Skeleton className="h-72" />
        {error && (
          <Alert variant="warning">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  const stages = normaliseStages(recording);
  const percent = Math.round(recordingProgress(recording));
  const current = stageCopy(stages.find((s) => s.status === 'in-progress')?.name);
  const failedStage = stageCopy(stages.find((s) => s.status === 'failed')?.name);
  const finishedAt = done ? recording.reportedAt : failed ? recording.failedAt : undefined;
  const programHref = recording.programId ? `/programs/${encodeURIComponent(recording.programId)}` : '/programs';

  const phases: Record<'upload' | 'processing' | 'report', PhaseState> = done
    ? { upload: 'done', processing: 'done', report: 'done' }
    : failed
      ? { upload: 'done', processing: 'failed', report: 'upcoming' }
      : isProcessed(status)
        ? { upload: 'done', processing: 'done', report: 'current' }
        : { upload: 'done', processing: 'current', report: 'upcoming' };

  return (
    <div data-testid="recording-journey" className="mx-auto max-w-3xl animate-fade-slide-up">
      <Link href={programHref} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Back to program
      </Link>

      <ProcessSteps {...phases} processingCaption={running ? `${percent}% · ${formatElapsed(recording.createdAt)}` : undefined} />

      <Card className="mb-4">
        <CardContent>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold">{recording.fileName}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {[recording.location, languageLabel(recording.language), recording.interviewDate && `Interview ${recording.interviewDate}`]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground" data-testid="recording-audit">
                Uploaded {formatDateTime(recording.createdAt)} by{' '}
                <span className="font-medium text-foreground" title={recording.uploadedByEmail || undefined}>
                  {recording.uploadedBy || 'unknown'}
                </span>
                {recording.uploadedByEmail && recording.uploadedByEmail !== recording.uploadedBy && <> ({recording.uploadedByEmail})</>}
              </p>
            </div>
            <RecordingStatusBadge recording={recording} />
          </div>
          <div className="mt-4">
            <div className="mb-1 flex justify-between text-xs text-muted-foreground">
              <span>{done ? 'All steps complete' : failed ? `Stopped at ${failedStage?.title ?? 'a step'}` : (current?.running ?? 'Starting…')}</span>
              <span>
                {formatElapsed(recording.createdAt, finishedAt)}
                {done && ' total'}
              </span>
            </div>
            <Progress value={percent} tone={failed ? 'destructive' : done ? 'success' : 'default'} label="Processing progress" />
          </div>
        </CardContent>
      </Card>

      {done && recording.programId && (
        <Alert variant="success" className="mb-4 flex-wrap items-center justify-between" data-testid="journey-report-ready">
          <div>
            <AlertTitle>Included in the program report</AlertTitle>
            <AlertDescription>This recording is part of the consolidated report for its program.</AlertDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <LatestReportButton programId={recording.programId} />
            <Button variant="outline" asChild>
              <Link href={programHref}>
                <FolderOpen /> Open program
              </Link>
            </Button>
          </div>
        </Alert>
      )}

      {failed && (
        <Alert variant="destructive" className="mb-4 flex-col" data-testid="journey-failed">
          <AlertTitle>Processing stopped at {failedStage?.title.toLowerCase() ?? 'a step'}</AlertTitle>
          <AlertDescription>
            {recording.failureReason && <>Reason: {recording.failureReason}. </>}
            Try uploading the audio again. If it keeps failing, share this recording ID with your administrator:
            <span className="mt-1 block font-mono text-xs">{recording.id}</span>
          </AlertDescription>
          <Button variant="destructive" size="sm" className="mt-2 self-start" asChild>
            <Link href={`/upload?programId=${encodeURIComponent(recording.programId)}`}>
              <UploadCloud /> Upload again
            </Link>
          </Button>
        </Alert>
      )}

      {running && (
        <Alert variant="info" className="mb-4">
          <Clock />
          <AlertDescription>
            Processing takes a few minutes, longer for long recordings. You can leave this page — the recording stays in its{' '}
            <Link href={programHref} className="font-medium text-primary underline">
              program
            </Link>
            .
          </AlertDescription>
        </Alert>
      )}

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="text-sm">What&apos;s happening</CardTitle>
        </CardHeader>
        <CardContent>
          <ol>
            {stages.map((stage, i) => (
              <StageRow key={stage.name} stage={stage} isLast={i === stages.length - 1} />
            ))}
          </ol>
        </CardContent>
      </Card>

      {isProcessed(status) && <RedactedTranscript recordingId={recording.id} fileName={recording.fileName} />}
    </div>
  );
}
