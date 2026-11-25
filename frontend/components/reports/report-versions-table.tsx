'use client';

/**
 * ReportVersionsTable — report versions with View / Download. Shared by the
 * program page and the all-reports page (which adds a Program column).
 */

import { useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Download, Eye, Filter, Globe2, Loader2, RotateCcw, Sparkles, TriangleAlert, UploadCloud } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { errorMessage } from '@/lib/api-client';
import { downloadReport, retryReport } from '@/lib/services/reports';
import { formatDateTime } from '@/lib/utils';
import type { ProgramReport } from '@/types';
import { programHref, reportHref } from '@/lib/routes';

function ScopeLabel({ report }: { report: ProgramReport }) {
  const Icon = report.scope === 'filtered' ? Filter : Globe2;
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className="inline-flex items-start gap-1.5 font-medium">
        <Icon className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span className="line-clamp-2" title={report.scopeLabel}>
          {report.scope === 'filtered' ? report.scopeLabel : 'All (every recording)'}
        </span>
      </span>
      {report.focus && (
        <span className="inline-flex items-start gap-1.5 text-xs text-muted-foreground" title={report.focus}>
          <Sparkles className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span className="line-clamp-1">Focus: {report.focus}</span>
        </span>
      )}
    </span>
  );
}

/** Generating / failed marker next to the version number. */
function StatusBadge({ report }: { report: ProgramReport }) {
  if (report.status === 'generating')
    return (
      <Badge variant="default">
        <Loader2 className="animate-spin" /> Writing…
      </Badge>
    );
  if (report.status === 'failed')
    return (
      <Badge variant="destructive" title={report.error || undefined}>
        <TriangleAlert /> Failed
      </Badge>
    );
  return null;
}

export default function ReportVersionsTable({
  reports,
  showProgram = false,
  latestIds = new Set<string>(),
  onChanged,
}: {
  reports: ProgramReport[];
  showProgram?: boolean;
  /** IDs of the newest version per scope — highlighted as "Latest" */
  latestIds?: Set<string>;
  /** Called after a version was retried, so the list reloads */
  onChanged?: () => void;
}) {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const handleRetry = async (report: ProgramReport) => {
    setRetryingId(report.id);
    try {
      await retryReport(report);
      toast.success(`Writing v${report.version} again`, { description: 'Usually ready in 1–5 minutes.' });
      onChanged?.();
    } catch (err) {
      toast.error('Could not try again', { description: errorMessage(err) });
    } finally {
      setRetryingId(null);
    }
  };

  const handleDownload = async (report: ProgramReport) => {
    setDownloadingId(report.id);
    try {
      await downloadReport(report);
    } catch (err) {
      toast.error('Download failed', { description: errorMessage(err) });
    } finally {
      setDownloadingId(null);
    }
  };

  const actions = (report: ProgramReport) =>
    report.status === 'failed' ? (
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="outline"
          onClick={() => handleRetry(report)}
          disabled={retryingId === report.id}
          title={report.error || undefined}
          data-testid={`report-retry-${report.id}`}
        >
          {retryingId === report.id ? <Loader2 className="animate-spin" /> : <RotateCcw />} Try again
        </Button>
      </div>
    ) : report.status === 'generating' ? (
      <p className="text-right text-xs text-muted-foreground">Usually ready in 1–5 minutes</p>
    ) : (
      <div className="flex justify-end gap-2">
        <Button size="sm" asChild data-testid={`report-view-${report.id}`}>
          <Link href={reportHref(report)}>
            <Eye /> View
          </Link>
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => handleDownload(report)}
          disabled={downloadingId === report.id}
          data-testid={`report-download-${report.id}`}
          aria-label={`Download version ${report.version} as Markdown`}
          title="Editable Markdown (.md) file"
        >
          {downloadingId === report.id ? <Loader2 className="animate-spin" /> : <Download />} Download
        </Button>
      </div>
    );

  const generatedLine = (r: ProgramReport) => (
    <>
      {formatDateTime(r.generatedAt)}
      <span className="block text-xs">
        {r.trigger === 'auto' ? (
          <span
            className="inline-flex items-center gap-1"
            title={r.batch?.failedFiles.length ? `Failed: ${r.batch.failedFiles.join(', ')}` : undefined}
          >
            <UploadCloud className="size-3" aria-hidden="true" />
            {r.batch
              ? `Automatic – upload of ${r.batch.recordingCount}${r.batch.uploadedBy ? ` by ${r.batch.uploadedBy}` : ''}${
                  r.batch.failedFiles.length ? ` (${r.batch.failedFiles.length} failed)` : ''
                }`
              : 'Automatic'}
          </span>
        ) : (
          `By ${r.generatedBy || 'unknown'}`
        )}
      </span>
    </>
  );

  return (
    <>
      {/* Desktop */}
      <Card className="hidden overflow-hidden md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs tracking-[0.04em] text-muted-foreground uppercase">
                {showProgram && <th className="px-4 py-3 font-semibold">Program</th>}
                <th className="px-4 py-3 font-semibold">Scope</th>
                <th className="px-4 py-3 font-semibold">Version</th>
                <th className="px-4 py-3 font-semibold">Generated</th>
                <th className="px-4 py-3 font-semibold">Recordings</th>
                <th className="px-4 py-3 font-semibold">Needs</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.id} className="border-b border-muted last:border-b-0 hover:bg-subtle" data-testid={`report-row-${r.id}`}>
                  {showProgram && (
                    <td className="max-w-48 truncate px-4 py-3">
                      <Link href={programHref(r.programId)} className="font-medium hover:text-primary">
                        {r.programName}
                      </Link>
                    </td>
                  )}
                  <td className="max-w-56 px-4 py-3">
                    <ScopeLabel report={r} />
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2">
                      v{r.version}
                      {latestIds.has(r.id) && r.status === 'ready' && <Badge variant="success">Latest</Badge>}
                      <StatusBadge report={r} />
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{generatedLine(r)}</td>
                  <td className="px-4 py-3 text-muted-foreground">{r.recordingCount}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {r.totalNeeds}
                    {r.criticalNeeds > 0 && <span className="ml-1 text-destructive">({r.criticalNeeds} critical)</span>}
                  </td>
                  <td className="px-4 py-3">{actions(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Mobile */}
      <div className="space-y-3 md:hidden">
        {reports.map((r) => (
          <Card key={r.id} className="p-4">
            {showProgram && <p className="mb-1 truncate text-xs font-medium text-primary">{r.programName}</p>}
            <div className="flex items-center justify-between gap-2">
              <ScopeLabel report={r} />
              <span className="inline-flex items-center gap-2 text-sm">
                v{r.version} {latestIds.has(r.id) && r.status === 'ready' && <Badge variant="success">Latest</Badge>}
                <StatusBadge report={r} />
              </span>
            </div>
            <p className="mt-1 mb-3 text-xs text-muted-foreground">
              {formatDateTime(r.generatedAt)} · {r.recordingCount} recordings · {r.totalNeeds} needs
            </p>
            {actions(r)}
          </Card>
        ))}
      </div>
    </>
  );
}

/** IDs of the newest READY report per scope (All, or each distinct filter + focus combination). */
export function latestPerScope(reports: ProgramReport[]): Set<string> {
  const seen = new Map<string, ProgramReport>();
  for (const r of reports) {
    if (r.status && r.status !== 'ready') continue;
    const key = `${r.programId}|${r.scopeKey}`;
    const current = seen.get(key);
    if (!current || r.version > current.version) seen.set(key, r);
  }
  return new Set([...seen.values()].map((r) => r.id));
}
