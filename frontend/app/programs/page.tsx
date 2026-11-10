'use client';

/**
 * Programs (/programs) — every program with its recording counts.
 */

import Link from 'next/link';
import { FolderOpen, MapPin, AudioLines, ChevronRight, UploadCloud } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { usePrograms } from '@/hooks/use-programs';
import { timeAgo } from '@/lib/utils';

export default function ProgramsPage() {
  const { data: programs, isLoading, error } = usePrograms();

  return (
    <div data-testid="programs-page">
      <PageHeader
        title="Programs"
        description="Recordings tagged with the same program name are grouped here and reported together."
        actions={
          <Button asChild data-testid="programs-upload-btn">
            <Link href="/upload">
              <UploadCloud /> Upload recordings
            </Link>
          </Button>
        }
      />

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {isLoading && (
        <div className="grid gap-4 md:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <Skeleton key={n} className="h-36" />
          ))}
        </div>
      )}

      {!isLoading && programs?.length === 0 && (
        <EmptyState
          icon={FolderOpen}
          title="No programs yet"
          description="Upload a recording and give it a program name — the program is created automatically. Later uploads with the same name are added to it."
          action={
            <Button asChild>
              <Link href="/upload">
                <UploadCloud /> Upload recordings
              </Link>
            </Button>
          }
        />
      )}

      {programs && programs.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {programs.map((p) => (
            <Link
              key={p.id}
              href={`/programs/${p.id}`}
              className="group rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              data-testid={`program-card-${p.id}`}
            >
              <Card className="h-full p-5 transition-shadow group-hover:shadow-md">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-semibold group-hover:text-primary">{p.name}</h2>
                    {p.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{p.description}</p>}
                  </div>
                  <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <AudioLines className="size-3.5" aria-hidden="true" /> {p.recordingCount ?? 0} recordings
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="size-3.5" aria-hidden="true" /> {p.locations.length} locations
                  </span>
                  {(p.processingCount ?? 0) > 0 && <Badge>{p.processingCount} processing</Badge>}
                  {(p.failedCount ?? 0) > 0 && <Badge variant="destructive">{p.failedCount} failed</Badge>}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {p.lastUploadAt ? `Last upload ${timeAgo(p.lastUploadAt)}` : `Created ${timeAgo(p.createdAt)}`}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
