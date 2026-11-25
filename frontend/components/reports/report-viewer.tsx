'use client';

/**
 * ReportViewer — one report version in a sandboxed iframe, with download,
 * save-as-PDF, full-screen and a switcher to the program's other versions.
 *
 * Decision: iframe srcDoc with sandbox="allow-same-origin" (no allow-scripts) |
 * generated reports are static HTML; same-origin lets us size the iframe to its content.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ChevronRight, Download, ExternalLink, Loader2, Printer, RotateCcw, Sparkles, Zap } from 'lucide-react';
import { Breadcrumbs } from '@/components/layout/page-header';
import { latestPerScope } from '@/components/reports/report-versions-table';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useProgram } from '@/hooks/use-programs';
import { useProgramReports, useReportHtml } from '@/hooks/use-reports';
import { errorMessage } from '@/lib/api-client';
import { downloadReport, openReport, reportLabel, retryReport } from '@/lib/services/reports';
import { formatDateTime, formatDay } from '@/lib/utils';
import type { ProgramReport } from '@/types';
import { programHref, recordingHref, reportHref } from '@/lib/routes';

function filterDates(report: ProgramReport): string {
  const { dateFrom, dateTo } = report.filters;
  if (dateFrom && dateTo) return `${formatDay(dateFrom)} – ${formatDay(dateTo)}`;
  if (dateFrom) return `From ${formatDay(dateFrom)}`;
  if (dateTo) return `Until ${formatDay(dateTo)}`;
  return 'Any date';
}

/** Version history detail: the filters and the exact recordings this version used. */
function VersionContents({ report }: { report: ProgramReport }) {
  const { data: program } = useProgram(report.programId);
  const byId = new Map((program?.recordings ?? []).map((r) => [r.id, r]));
  return (
    <details className="group mt-3 rounded-sm border border-divider text-[13px]" data-testid="version-contents">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2.5 font-medium">
        <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
        What this version includes · {report.recordingIds.length || report.recordingCount} recording
        {report.recordingCount === 1 ? '' : 's'}
      </summary>
      <div className="space-y-3 border-t border-divider px-3 py-3">
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="text-muted-foreground">Locations</dt>
          <dd>{report.filters.locations.length ? report.filters.locations.join(', ') : 'All locations'}</dd>
          <dt className="text-muted-foreground">Upload dates</dt>
          <dd>{filterDates(report)}</dd>
          <dt className="text-muted-foreground">Focus</dt>
          <dd>{report.focus || 'None'}</dd>
          <dt className="text-muted-foreground">Written analysis</dt>
          <dd>
            {report.status !== 'ready'
              ? '—'
              : report.analysis === 'written'
                ? 'Yes (AI, from anonymized interviews)'
                : report.analysis === 'legacy'
                  ? 'No — made before AI writing was added'
                  : 'Unavailable — figures only'}
          </dd>
        </dl>
        {report.recordingIds.length > 0 ? (
          <ul className="max-h-64 divide-y divide-divider overflow-y-auto rounded-sm bg-subtle">
            {report.recordingIds.map((id) => {
              const rec = byId.get(id);
              return (
                <li key={id} className="flex items-center justify-between gap-3 px-3 py-2">
                  {rec ? (
                    <Link href={recordingHref(id)} className="truncate font-mono text-xs hover:text-primary" title={rec.fileName}>
                      {rec.fileName}
                    </Link>
                  ) : (
                    <span className="truncate font-mono text-xs text-muted-foreground">{id} (no longer available)</span>
                  )}
                  {rec && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {rec.location} · uploaded {formatDay(rec.uploadDate || rec.createdAt.slice(0, 10))}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground">The recording list isn’t available for this older version.</p>
        )}
      </div>
    </details>
  );
}

export default function ReportViewer({ programId, reportId }: { programId: string; reportId: string }) {
  const router = useRouter();
  const { reports, isLoading: reportsLoading, refresh: refreshReports } = useProgramReports(programId);
  const [retrying, setRetrying] = useState(false);
  const report = reports.find((r) => r.id === reportId);
  // The HTML exists only once the version is written (the list polls until then)
  const { html, isLoading: htmlLoading, error } = useReportHtml(programId, reportId, report?.status === 'ready');
  const [iframeHeight, setIframeHeight] = useState(900);
  const isLoading = reportsLoading || (report?.status === 'ready' && htmlLoading);
  const latestIds = useMemo(() => latestPerScope(reports), [reports]);
  // Other versions with the same scope, newest first
  const siblings = report ? reports.filter((r) => r.scopeKey === report.scopeKey) : [];

  const programPage = programHref(programId);
  const crumbs = (
    <Breadcrumbs
      back={{ label: 'Back to program', href: programPage }}
      crumbs={[
        { label: 'Programs', href: '/programs' },
        { label: report?.programName || 'Program', href: programPage },
        { label: 'Summary report' },
      ]}
    />
  );

  if (isLoading) {
    return (
      <div className="space-y-4" data-testid="report-viewer">
        <Skeleton className="h-16 w-72" />
        <Skeleton className="h-[600px] rounded-lg" />
      </div>
    );
  }

  if (report && report.status !== 'ready') {
    const generating = report.status === 'generating';
    return (
      <div className="mx-auto max-w-[836px] space-y-4" data-testid="report-viewer">
        {crumbs}
        <Alert
          variant={generating ? 'info' : 'destructive'}
          className="flex-col"
          data-testid={generating ? 'report-generating' : 'report-failed'}
        >
          <AlertTitle className="flex items-center gap-2">
            {generating && <Loader2 className="size-4 animate-spin" />}
            {generating ? `Writing ${reportLabel(report)}…` : `${reportLabel(report)} could not be generated`}
          </AlertTitle>
          <AlertDescription>
            {generating
              ? `Claude is reading ${report.recordingCount} anonymized interview${report.recordingCount === 1 ? '' : 's'} location by location. This usually takes 1–5 minutes; the report opens here when it is ready, and you can leave this page.`
              : `${report.error || 'Something went wrong.'} Try again to rebuild this version with the same recordings, filters and focus.`}
          </AlertDescription>
          {!generating && (
            <Button
              size="sm"
              variant="destructive"
              className="mt-2 self-start"
              disabled={retrying}
              data-testid="report-retry-btn"
              onClick={async () => {
                setRetrying(true);
                try {
                  await retryReport(report);
                  toast.success(`Writing v${report.version} again`, { description: 'Usually ready in 1–5 minutes.' });
                  await refreshReports();
                } catch (err) {
                  toast.error('Could not try again', { description: errorMessage(err) });
                } finally {
                  setRetrying(false);
                }
              }}
            >
              {retrying ? <Loader2 className="animate-spin" /> : <RotateCcw />} Try again
            </Button>
          )}
        </Alert>
        <VersionContents report={report} />
      </div>
    );
  }

  if (error || !html) {
    return (
      <div className="space-y-4" data-testid="report-viewer">
        {crumbs}
        <Alert variant="destructive">
          <AlertDescription>{error ?? 'Report not found.'}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div data-testid="report-viewer" className="mx-auto max-w-[836px] animate-fade-slide-up">
      {crumbs}

      <article className="overflow-hidden rounded-lg border bg-card">
        <header className="px-6 pt-10 pb-6 sm:px-12">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-xs font-semibold tracking-[0.04em] text-primary uppercase">
              Summary report · v{report?.version ?? '–'}
              {report && (latestIds.has(report.id) ? ' · Latest' : ' · Older version')}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => openReport(html)} data-testid="open-report-btn">
                <ExternalLink /> Full screen
              </Button>
              <Button size="sm" variant="outline" onClick={() => openReport(html, { print: true })} data-testid="download-pdf-btn">
                <Printer /> Save as PDF
              </Button>
              <Button
                size="sm"
                disabled={!report}
                onClick={() =>
                  report &&
                  downloadReport(report).catch((err) =>
                    toast.error('Download failed', {
                      description: errorMessage(err),
                    }),
                  )
                }
                data-testid="download-report-btn"
                title="Editable Markdown (.md) file"
              >
                <Download /> Download (.md)
              </Button>
            </div>
          </div>
          <h1 className="mt-3 font-serif text-[32px] leading-[1.25] font-semibold">{report?.programName ?? 'Summary report'}</h1>
          {report && (
            <p className="mt-3 text-sm text-muted-foreground">
              {report.scopeLabel} · {report.recordingCount} audio file
              {report.recordingCount === 1 ? '' : 's'} · generated {formatDateTime(report.generatedAt, 'long')}{' '}
              {report.trigger === 'auto' ? (
                <span className="inline-flex items-center gap-1">
                  · <Zap className="size-3" aria-hidden="true" /> automatically
                  {report.batch && ` after an upload of ${report.batch.recordingCount}`}
                </span>
              ) : (
                `· by ${report.generatedBy || 'unknown'}`
              )}
            </p>
          )}
          {report?.focus && (
            <p className="mt-2 inline-flex items-start gap-1.5 text-sm" data-testid="report-focus">
              <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <span>
                <span className="font-medium">Focus:</span> {report.focus}
              </span>
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-sm bg-subtle px-3 py-2.5">
            <p className="text-[13px] text-muted-foreground">
              {report?.analysis === 'figures'
                ? 'Figures only — the written analysis was unavailable for this version. Generate the report again to add it.'
                : report?.analysis === 'legacy'
                  ? 'Made before AI writing was added — figures only. Generate the report again for the written analysis.'
                  : 'Written by AI from anonymized interviews. Figures are counted exactly; quotes are checked against the transcripts.'}
            </p>
            {siblings.length > 1 && report && (
              <div className="flex items-center gap-2">
                <label htmlFor="version-switch" className="text-[13px] text-muted-foreground">
                  Version
                </label>
                <Select
                  id="version-switch"
                  value={report.id}
                  onChange={(e) => {
                    const target = siblings.find((r) => r.id === e.target.value);
                    if (target) router.push(reportHref(target));
                  }}
                  className="h-9 w-52"
                >
                  {siblings.map((r) => (
                    <option key={r.id} value={r.id}>
                      v{r.version} — {formatDateTime(r.generatedAt)}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
          {report && <VersionContents report={report} />}
        </header>
        <iframe
          data-testid="report-iframe"
          srcDoc={html}
          sandbox="allow-same-origin"
          title={report ? `${report.programName} ${reportLabel(report)}` : 'Report'}
          className="w-full border-t border-divider bg-white"
          style={{ height: iframeHeight }}
          onLoad={(e) => {
            const doc = e.currentTarget.contentDocument;
            if (doc?.documentElement) setIframeHeight(Math.max(600, doc.documentElement.scrollHeight + 16));
          }}
        />
      </article>
    </div>
  );
}
