'use client';

/**
 * ReportViewer — one report version in a sandboxed iframe, with download,
 * save-as-PDF, full-screen and a switcher to the program's other versions.
 *
 * Decision: iframe srcDoc with sandbox="allow-same-origin" (no allow-scripts) |
 * generated reports are static HTML; same-origin lets us size the iframe to its content.
 */

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Download, ExternalLink, Printer, Zap } from 'lucide-react';
import { Breadcrumbs } from '@/components/layout/page-header';
import { latestPerScope, reportHref } from '@/components/reports/report-versions-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useProgramReports, useReportHtml } from '@/hooks/use-reports';
import { errorMessage } from '@/lib/api-client';
import { downloadReport, openReport, reportLabel } from '@/lib/services/reports';
import { formatDateTime } from '@/lib/utils';

export default function ReportViewer({ programId, reportId }: { programId: string; reportId: string }) {
  const router = useRouter();
  const { html, isLoading, error } = useReportHtml(programId, reportId);
  const { reports } = useProgramReports(programId);
  const [iframeHeight, setIframeHeight] = useState(900);

  const report = reports.find((r) => r.id === reportId);
  const latestIds = useMemo(() => latestPerScope(reports), [reports]);
  // Other versions with the same scope, newest first
  const siblings = report ? reports.filter((r) => r.scopeKey === report.scopeKey) : [];

  const programHref = `/programs/${encodeURIComponent(programId)}`;
  const crumbs = (
    <Breadcrumbs
      back={{ label: 'Back to program', href: programHref }}
      crumbs={[
        { label: 'Programs', href: '/programs' },
        { label: report?.programName || 'Program', href: programHref },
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
                onClick={() => report && downloadReport(report, html).catch((err) => toast.error('Download failed', { description: errorMessage(err) }))}
                data-testid="download-report-btn"
              >
                <Download /> Download
              </Button>
            </div>
          </div>
          <h1 className="mt-3 font-serif text-[32px] leading-[1.25] font-semibold">{report?.programName ?? 'Summary report'}</h1>
          {report && (
            <p className="mt-3 text-sm text-muted-foreground">
              {report.scopeLabel} · {report.recordingCount} audio file{report.recordingCount === 1 ? '' : 's'} · generated{' '}
              {formatDateTime(report.generatedAt, 'long')}{' '}
              {report.trigger === 'auto' ? (
                <span className="inline-flex items-center gap-1">
                  · <Zap className="size-3" aria-hidden="true" /> automatically{report.batch && ` after an upload of ${report.batch.recordingCount}`}
                </span>
              ) : (
                `· by ${report.generatedBy || 'unknown'}`
              )}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-sm bg-subtle px-3 py-2.5">
            <p className="text-[13px] text-muted-foreground">Report format is a placeholder until Prosper Global shares the written report they want.</p>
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
