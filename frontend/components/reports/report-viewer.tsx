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
import { ArrowLeft, Download, ExternalLink, Printer, Zap } from 'lucide-react';
import { latestPerScope, reportHref } from '@/components/reports/report-versions-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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

  const back = (
    <Button variant="outline" asChild data-testid="back-btn">
      <Link href={`/programs/${encodeURIComponent(programId)}`}>
        <ArrowLeft /> Back to program
      </Link>
    </Button>
  );

  if (isLoading) {
    return (
      <div className="space-y-4" data-testid="report-viewer">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-20" />
        <Skeleton className="h-[600px]" />
      </div>
    );
  }

  if (error || !html) {
    return (
      <div className="space-y-4" data-testid="report-viewer">
        {back}
        <Alert variant="destructive">
          <AlertDescription>{error ?? 'Report not found.'}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div data-testid="report-viewer" className="animate-fade-slide-up">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {back}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => openReport(html)} data-testid="open-report-btn">
            <ExternalLink /> Full screen
          </Button>
          <Button variant="outline" onClick={() => openReport(html, { print: true })} data-testid="download-pdf-btn">
            <Printer /> Save as PDF
          </Button>
          <Button
            disabled={!report}
            onClick={() => report && downloadReport(report, html).catch((err) => toast.error('Download failed', { description: errorMessage(err) }))}
            data-testid="download-report-btn"
          >
            <Download /> Download
          </Button>
        </div>
      </div>

      {report && (
        <Card className="mb-4">
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate text-sm text-muted-foreground">{report.programName}</p>
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                {reportLabel(report)}
                {latestIds.has(report.id) ? <Badge variant="success">Latest</Badge> : <Badge variant="muted">Older version</Badge>}
              </h2>
              <p className="text-sm text-muted-foreground">
                Generated {formatDateTime(report.generatedAt, 'long')} ·{' '}
                {report.trigger === 'auto' ? (
                  <span className="inline-flex items-center gap-1">
                    <Zap className="size-3" /> automatically
                    {report.batch && ` after an upload of ${report.batch.recordingCount}`}
                  </span>
                ) : (
                  `by ${report.generatedBy || 'unknown'}`
                )}{' '}
                · {report.recordingCount} recordings · {report.totalNeeds} needs
              </p>
            </div>
            {siblings.length > 1 && (
              <div className="flex items-center gap-2">
                <label htmlFor="version-switch" className="text-sm text-muted-foreground">
                  Version
                </label>
                <Select
                  id="version-switch"
                  value={report.id}
                  onChange={(e) => {
                    const target = siblings.find((r) => r.id === e.target.value);
                    if (target) router.push(reportHref(target));
                  }}
                  className="h-9 w-56"
                >
                  {siblings.map((r) => (
                    <option key={r.id} value={r.id}>
                      v{r.version} — {formatDateTime(r.generatedAt)}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="overflow-hidden">
        <iframe
          data-testid="report-iframe"
          srcDoc={html}
          sandbox="allow-same-origin"
          title={report ? `${report.programName} ${reportLabel(report)}` : 'Report'}
          className="w-full bg-white"
          style={{ height: iframeHeight }}
          onLoad={(e) => {
            const doc = e.currentTarget.contentDocument;
            if (doc?.documentElement) setIframeHeight(Math.max(600, doc.documentElement.scrollHeight + 16));
          }}
        />
      </Card>
    </div>
  );
}
