'use client';

/**
 * RecordingJourney (/recordings/[id]) — Figma "06 File report" / "07 File transcript":
 * how the file was analyzed (4 steps), Report and Transcript (anonymized) tabs,
 * and a File details sidebar. While processing, the steps update live.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Clock, Download, Eye, Loader2, SearchX, UploadCloud, X } from 'lucide-react';
import { Breadcrumbs } from '@/components/layout/page-header';
import FileReport, { fileReportHtml } from '@/components/recordings/file-report';
import { RecordingStatusBadge } from '@/components/recordings/recording-status';
import RedactedTranscript from '@/components/recordings/redacted-transcript';
import { latestPerScope, reportHref } from '@/components/reports/report-versions-table';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { useProgram, useRecording, useRecordingAnalysis } from '@/hooks/use-programs';
import { useProgramReports } from '@/hooks/use-reports';
import { FILE_STEPS, isDone, isProcessed, languageLabel, stageCopy } from '@/lib/constants/pipeline';
import { cn, formatDay, formatShortDateTime } from '@/lib/utils';
import type { PipelineStage, Recording, RecordingAnalysis } from '@/types';

type Tab = 'report' | 'transcript';

function stepDetail(stage: string, recording: Recording, analysis?: RecordingAnalysis | null): string {
  const lang = languageLabel(recording.language);
  switch (stage) {
    case 'Transcribe':
      return lang ? `${lang} audio` : 'Language detected automatically';
    case 'Translate':
      return `${lang || 'Source language'} → English`;
    case 'Redact': {
      const total = analysis?.redaction.total;
      return typeof total === 'number' ? `${total} identifier${total === 1 ? '' : 's'} removed` : 'Personal information removed';
    }
    default: {
      const n = recording.needCount ?? analysis?.needs.length;
      return typeof n === 'number' ? `${n} need${n === 1 ? '' : 's'} identified` : 'Needs identified';
    }
  }
}

const stepIcon: Record<PipelineStage['status'], { Icon: typeof Check; className: string }> = {
  complete: { Icon: Check, className: 'bg-primary text-primary-foreground' },
  'in-progress': { Icon: Loader2, className: 'bg-info-soft text-info [&>svg]:animate-spin' },
  failed: { Icon: X, className: 'bg-destructive text-destructive-foreground' },
  pending: { Icon: Clock, className: 'bg-muted text-muted-foreground' },
};

function AnalyzedSteps({ recording, analysis }: { recording: Recording; analysis?: RecordingAnalysis | null }) {
  const byName = new Map(recording.stages.map((s) => [s.name, s.status]));
  return (
    <section aria-label="How this file was analyzed" className="mb-6 rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold">How this file was analyzed</h2>
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {FILE_STEPS.map((step) => {
          const status = byName.get(step.stage) ?? 'pending';
          const { Icon, className } = stepIcon[status];
          const copy = stageCopy(step.stage);
          return (
            <li key={step.stage} className="flex items-center gap-3 rounded-md bg-subtle px-3 py-3" data-testid={`file-step-${step.stage.toLowerCase()}`}>
              <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full', className)}>
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{step.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {status === 'complete'
                    ? stepDetail(step.stage, recording, analysis)
                    : status === 'in-progress'
                      ? copy?.running
                      : status === 'failed'
                        ? 'This step failed'
                        : 'Waiting'}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function DetailRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{value || '—'}</dd>
    </div>
  );
}

function LatestReportLink({ programId }: { programId: string }) {
  const { reports } = useProgramReports(programId);
  const latestIds = latestPerScope(reports);
  const latest = reports.find((r) => r.scope === 'program' && latestIds.has(r.id));
  if (!latest) return null;
  return (
    <Button variant="outline" className="w-full" asChild data-testid="journey-view-report">
      <Link href={reportHref(latest)}>
        <Eye /> Summary report v{latest.version}
      </Link>
    </Button>
  );
}

export default function RecordingJourney({ recordingId }: { recordingId: string }) {
  const { data: recording, isLoading, error, notFound } = useRecording(recordingId);
  const processed = isProcessed(recording?.status);
  const { data: analysis } = useRecordingAnalysis(recordingId, processed);
  const { data: program } = useProgram(recording?.programId ?? '');
  const [tab, setTab] = useState<Tab>('report');
  // Deep link: /recordings/<id>#transcript opens the transcript tab
  useEffect(() => {
    if (window.location.hash === '#transcript') setTab('transcript');
  }, []);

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
      <div className="space-y-4">
        <Skeleton className="h-24 w-96" />
        <Skeleton className="h-28" />
        <Skeleton className="h-96" />
        {error && (
          <Alert variant="warning">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  const failed = recording.status === 'failed';
  const programHref = recording.programId ? `/programs/${encodeURIComponent(recording.programId)}` : '/programs';
  const programName = program?.name ?? 'Program';

  const downloadReport = () => {
    if (!analysis) return;
    const url = URL.createObjectURL(new Blob([fileReportHtml(recording.fileName, analysis, recording.location)], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${recording.fileName.replace(/\.[^.]+$/, '') || 'recording'}-report.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  return (
    <div data-testid="recording-journey" className="animate-fade-slide-up">
      <Breadcrumbs
        back={{ label: 'Back to all files', href: programHref }}
        crumbs={[{ label: 'Programs', href: '/programs' }, { label: programName, href: programHref }, { label: recording.fileName }]}
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate font-mono text-[26px] leading-[1.3] font-medium" title={recording.fileName}>
            {recording.fileName}
          </h1>
          <RecordingStatusBadge recording={recording} />
        </div>
        {processed && (
          <Button variant="outline" onClick={downloadReport} disabled={!analysis?.available} data-testid="download-file-report-btn">
            <Download /> Download report
          </Button>
        )}
      </div>

      <AnalyzedSteps recording={recording} analysis={analysis} />

      {failed && (
        <Alert variant="destructive" className="mb-5 flex-col" data-testid="journey-failed">
          <AlertTitle>Processing stopped</AlertTitle>
          <AlertDescription>
            {recording.failureReason && <>Reason: {recording.failureReason}. </>}
            Try uploading the audio again. If it keeps failing, share this recording ID with your administrator:{' '}
            <span className="font-mono text-xs">{recording.id}</span>
          </AlertDescription>
          <Button variant="destructive" size="sm" className="mt-2 self-start" asChild>
            <Link href={`/upload?programId=${encodeURIComponent(recording.programId)}`}>
              <UploadCloud /> Upload again
            </Link>
          </Button>
        </Alert>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <section className="overflow-hidden rounded-lg border bg-card">
          <div className="border-b border-divider px-3 py-2.5">
            <Segmented<Tab>
              label="File views"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'report', label: 'Report' },
                { value: 'transcript', label: 'Transcript (anonymized)' },
              ]}
            />
          </div>
          <div className="px-6 pt-6 pb-8 sm:px-8">
            {!processed ? (
              <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
                {failed ? (
                  'No report — processing stopped before analysis.'
                ) : (
                  <>
                    <Loader2 className="size-4 animate-spin" /> The report and anonymized transcript appear when analysis finishes. You can leave
                    this page.
                  </>
                )}
              </p>
            ) : tab === 'report' ? (
              analysis ? (
                analysis.available ? (
                  <FileReport analysis={analysis} location={recording.location} />
                ) : (
                  <p className="text-sm text-muted-foreground">The analysis for this file is no longer available (working files are kept for 90 days).</p>
                )
              ) : (
                <Skeleton className="h-64" />
              )
            ) : (
              <RedactedTranscript recordingId={recording.id} analysis={analysis} />
            )}
          </div>
        </section>

        <aside className="space-y-4">
          <section className="rounded-lg border bg-card p-5" aria-label="File details">
            <h2 className="mb-2 text-base font-semibold">File details</h2>
            <dl data-testid="recording-audit">
              <DetailRow label="Program" value={programName} />
              <DetailRow label="Location" value={recording.location} />
              <DetailRow label="Language" value={recording.language ? `${languageLabel(recording.language)} → English` : 'Auto-detected'} />
              <DetailRow label="Interview date" value={recording.interviewDate ? formatDay(recording.interviewDate) : undefined} />
              <DetailRow label="Uploaded by" value={recording.uploadedBy} />
              <DetailRow label="Uploaded" value={formatShortDateTime(recording.createdAt)} />
              {recording.notes && <DetailRow label="Notes" value={recording.notes} />}
            </dl>
          </section>
          {isDone(recording.status) && recording.programId && <LatestReportLink programId={recording.programId} />}
          <Button variant="outline" className="w-full" asChild>
            <Link href={programHref}>Back to all files</Link>
          </Button>
        </aside>
      </div>
    </div>
  );
}
