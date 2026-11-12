'use client';

/**
 * Program page (/programs/[programId]) — Figma "05 Assessment": header with
 * Upload audio / Generate summary report, the pipeline card, the audio files table
 * and the program's summary reports (latest, generate with filters, history).
 */

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { SearchX, UploadCloud } from 'lucide-react';
import { Breadcrumbs, PageHeader } from '@/components/layout/page-header';
import PipelineOverview from '@/components/programs/pipeline-overview';
import RecordingsTable from '@/components/programs/recordings-table';
import ProgramReportsPanel from '@/components/reports/program-reports-panel';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useProgram } from '@/hooks/use-programs';
import { languageLabel } from '@/lib/constants/pipeline';
import { formatDayRange } from '@/lib/utils';

export default function ProgramPage() {
  const { programId } = useParams<{ programId: string }>();
  const { data: program, isLoading, error, notFound } = useProgram(programId);

  if (notFound) {
    return (
      <EmptyState
        icon={SearchX}
        title="Program not found"
        action={
          <Button asChild>
            <Link href="/programs">Back to all programs</Link>
          </Button>
        }
      />
    );
  }

  if (isLoading || !program) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-96" />
        <Skeleton className="h-56" />
        <Skeleton className="h-80" />
        {error && (
          <Alert variant="warning">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  const languages = program.languages?.map(languageLabel).join(', ') ?? '';
  const subtitle = [
    program.locations.length ? program.locations.join(', ') : null,
    languages || null,
    formatDayRange(program.firstRecordingDate, program.lastRecordingDate) || null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div data-testid="program-page" className="animate-fade-slide-up">
      <Breadcrumbs back={{ label: 'Back to all programs', href: '/programs' }} crumbs={[{ label: 'Programs', href: '/programs' }, { label: program.name }]} />
      <PageHeader
        title={program.name}
        description={subtitle || 'No recordings yet'}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href={`/upload?programId=${encodeURIComponent(program.id)}`}>
                <UploadCloud /> Upload audio
              </Link>
            </Button>
            <Button asChild data-testid="goto-reports-btn">
              <a href="#reports">Generate summary report</a>
            </Button>
          </>
        }
      />

      <PipelineOverview recordings={program.recordings} languages={languages} />

      <RecordingsTable program={program} />

      <p className="mt-4 text-[13px] text-muted-foreground">
        Transcription: Amazon Transcribe, Whisper as fallback · Translation to English · Anonymization before any report is written.
      </p>

      <div id="reports" className="mt-10 scroll-mt-20">
        <h2 className="mb-4 text-xl font-semibold">Summary reports</h2>
        <ProgramReportsPanel program={program} />
      </div>
    </div>
  );
}
