'use client';

/**
 * Program page (/programs/[programId]) — recordings and consolidated reports.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, AudioLines, CheckCircle2, Loader2, MapPin, SearchX, UploadCloud } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import RecordingsTable from '@/components/programs/recordings-table';
import ProgramReportsPanel from '@/components/reports/program-reports-panel';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { useProgram } from '@/hooks/use-programs';
import type { LucideIcon } from 'lucide-react';

function Stat({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: number; tone?: string }) {
  return (
    <Card className="flex items-center gap-3 p-4">
      <span className={`flex size-9 items-center justify-center rounded-full bg-muted ${tone ?? 'text-primary'}`}>
        <Icon className="size-4.5" aria-hidden="true" />
      </span>
      <div>
        <p className="text-xl font-semibold leading-none">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{label}</p>
      </div>
    </Card>
  );
}

export default function ProgramPage() {
  const { programId } = useParams<{ programId: string }>();
  const { data: program, isLoading, error, notFound } = useProgram(programId);
  const [tab, setTab] = useState<'recordings' | 'reports'>('recordings');

  if (notFound) {
    return (
      <EmptyState
        icon={SearchX}
        title="Program not found"
        action={
          <Button asChild>
            <Link href="/programs">Back to programs</Link>
          </Button>
        }
      />
    );
  }

  if (isLoading || !program) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-3 sm:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <Skeleton key={n} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-64" />
        {error && (
          <Alert variant="warning">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  return (
    <div data-testid="program-page" className="animate-fade-slide-up">
      <Link href="/programs" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Programs
      </Link>
      <PageHeader
        title={program.name}
        description={program.description || undefined}
        actions={
          <Button asChild>
            <Link href={`/upload?programId=${encodeURIComponent(program.id)}`}>
              <UploadCloud /> Upload recordings
            </Link>
          </Button>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon={AudioLines} label="Recordings" value={program.recordingCount ?? 0} />
        <Stat icon={MapPin} label="Locations" value={program.locations.length} />
        <Stat icon={CheckCircle2} label="Processed" value={program.processedCount ?? 0} tone="text-success" />
        {(program.failedCount ?? 0) > 0 ? (
          <Stat icon={AlertTriangle} label="Failed" value={program.failedCount ?? 0} tone="text-destructive" />
        ) : (
          <Stat icon={Loader2} label="Processing" value={program.processingCount ?? 0} />
        )}
      </div>

      <div className="mb-4">
        <Segmented
          label="Program sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'recordings', label: 'Recordings', count: program.recordings.length },
            { value: 'reports', label: 'Reports' },
          ]}
        />
      </div>

      {tab === 'recordings' ? <RecordingsTable program={program} /> : <ProgramReportsPanel program={program} />}
    </div>
  );
}
