'use client';

/**
 * Programs (/programs) — Figma "03 Assessments" table, for programs.
 *
 * A program is a tag typed at upload (no create step), so the primary action is
 * "Upload audio". Each row: program, locations, languages, recording dates, files
 * processed, and the summary-report state.
 */

import Link from 'next/link';
import { FolderOpen, UploadCloud } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { usePrograms } from '@/hooks/use-programs';
import { languageLabel } from '@/lib/constants/pipeline';
import { formatDayRange } from '@/lib/utils';
import type { Program } from '@/types';
import { programHref } from '@/lib/routes';

/** Summary report state for the list (Figma: Waiting for files / Ready to generate / Ready). */
function summaryReportState(p: Program): { label: string; variant: 'success' | 'muted' | 'default' | 'destructive' } {
  const processed = p.processedCount ?? 0;
  if ((p.processingCount ?? 0) > 0) return { label: 'Waiting for files', variant: 'muted' };
  if (processed === 0) return (p.failedCount ?? 0) > 0 ? { label: 'Files failed', variant: 'destructive' } : { label: 'No files yet', variant: 'muted' };
  if ((p.reportedCount ?? 0) >= processed) return { label: 'Ready', variant: 'success' };
  return { label: 'Ready to generate', variant: 'muted' };
}

const TH = 'px-3 py-3 text-left text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase first:pl-4 last:pr-4';

export default function ProgramsPage() {
  const { data: programs, isLoading, error } = usePrograms();

  return (
    <div data-testid="programs-page">
      <PageHeader
        title="Programs"
        description="Each program groups the recordings uploaded under its name, from any number of locations, and gets one summary report."
        actions={
          <Button asChild data-testid="programs-upload-btn">
            <Link href="/upload">
              <UploadCloud /> Upload audio
            </Link>
          </Button>
        }
      />

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {isLoading && <Skeleton className="h-80 rounded-lg" />}

      {!isLoading && programs?.length === 0 && (
        <EmptyState
          icon={FolderOpen}
          title="No programs yet"
          description="Upload audio and type a program name — the program is created with the first upload. Later uploads with the same name are added to it."
          action={
            <Button asChild>
              <Link href="/upload">
                <UploadCloud /> Upload audio
              </Link>
            </Button>
          }
        />
      )}

      {programs && programs.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b">
                  <th className={TH}>Program</th>
                  <th className={TH}>Locations</th>
                  <th className={TH}>Language</th>
                  <th className={TH}>Dates</th>
                  <th className={TH}>Audio files</th>
                  <th className={TH}>Summary report</th>
                </tr>
              </thead>
              <tbody>
                {programs.map((p) => {
                  const total = p.recordingCount ?? 0;
                  const processed = p.processedCount ?? 0;
                  const state = summaryReportState(p);
                  return (
                    <tr key={p.id} className="border-b border-muted last:border-b-0 hover:bg-subtle" data-testid={`program-row-${p.id}`}>
                      <td className="max-w-80 py-4 pr-3 pl-4">
                        <Link href={programHref(p.id)} className="font-semibold text-primary hover:underline">
                          {p.name}
                        </Link>
                        <p className="mt-0.5 text-[13px] text-muted-foreground">
                          {total} recording{total === 1 ? '' : 's'}
                          {(p.failedCount ?? 0) > 0 && <span className="text-destructive"> · {p.failedCount} failed</span>}
                        </p>
                      </td>
                      <td className="max-w-56 px-3 py-4">
                        <span className="line-clamp-2" title={p.locations.join(', ')}>
                          {p.locations.length ? p.locations.join(', ') : <span className="text-muted-foreground">—</span>}
                        </span>
                      </td>
                      <td className="px-3 py-4">
                        {p.languages?.length ? p.languages.map(languageLabel).join(', ') : <span className="text-muted-foreground">Auto</span>}
                      </td>
                      <td className="px-3 py-4 whitespace-nowrap">{formatDayRange(p.firstRecordingDate, p.lastRecordingDate) || '—'}</td>
                      <td className="w-44 px-3 py-4">
                        <p className="mb-1.5 text-[13px]">
                          {processed} of {total} processed
                        </p>
                        <Progress value={total ? (processed / total) * 100 : 0} label={`${p.name} files processed`} />
                      </td>
                      <td className="py-4 pr-4 pl-3">
                        <Badge variant={state.variant}>{state.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
