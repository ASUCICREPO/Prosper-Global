'use client';

/**
 * RecordingsTable — a program's recordings with location filter, uploader and status.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AudioLines, ChevronRight, FileText, Inbox, UploadCloud } from 'lucide-react';
import { RecordingProgressBar, RecordingStatusBadge } from '@/components/recordings/recording-status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/input';
import { isProcessed, languageLabel } from '@/lib/constants/pipeline';
import { formatDateTime } from '@/lib/utils';
import type { ProgramDetail } from '@/types';

export default function RecordingsTable({ program }: { program: ProgramDetail }) {
  const [location, setLocation] = useState('');
  const recordings = useMemo(
    () => (location ? program.recordings.filter((r) => r.location === location) : program.recordings),
    [program.recordings, location],
  );
  const uploadHref = `/upload?programId=${encodeURIComponent(program.id)}`;

  if (program.recordings.length === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title="No recordings yet"
        description="Upload interview recordings to this program. Each one is transcribed, translated, redacted and added to the program report."
        action={
          <Button asChild>
            <Link href={uploadHref}>
              <UploadCloud /> Upload recordings
            </Link>
          </Button>
        }
      />
    );
  }

  return (
    <div data-testid="recordings-table">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor="recording-location-filter" className="text-sm text-muted-foreground">
            Location
          </label>
          <Select id="recording-location-filter" value={location} onChange={(e) => setLocation(e.target.value)} className="h-9 w-56">
            <option value="">All locations</option>
            {program.locations.map((loc) => (
              <option key={loc} value={loc}>
                {loc} ({program.recordings.filter((r) => r.location === loc).length})
              </option>
            ))}
          </Select>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href={uploadHref}>
            <UploadCloud /> Upload recordings
          </Link>
        </Button>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-muted-foreground">
                <th className="px-4 py-3 font-medium">Recording</th>
                <th className="px-4 py-3 font-medium">Location</th>
                <th className="px-4 py-3 font-medium">Uploaded by</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {recordings.map((r) => (
                <tr key={r.id} className="border-b last:border-b-0 hover:bg-muted/40" data-testid={`recording-row-${r.id}`}>
                  <td className="max-w-64 px-4 py-3">
                    <Link href={`/recordings/${r.id}`} className="flex items-center gap-2 font-medium hover:text-primary">
                      <AudioLines className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate">{r.fileName}</span>
                    </Link>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {[formatDateTime(r.createdAt), languageLabel(r.language)].filter(Boolean).join(' · ')}
                    </p>
                  </td>
                  <td className="max-w-48 truncate px-4 py-3 text-muted-foreground">{r.location || '—'}</td>
                  <td className="px-4 py-3 text-muted-foreground">{r.uploadedBy || '—'}</td>
                  <td className="w-64 px-4 py-3">
                    <RecordingStatusBadge recording={r} />
                    <RecordingProgressBar recording={r} className="mt-2 h-1.5" />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {isProcessed(r.status) && (
                        <Button size="sm" variant="ghost" asChild>
                          <Link href={`/recordings/${r.id}#transcript`} aria-label={`Redacted transcript of ${r.fileName}`}>
                            <FileText /> Transcript
                          </Link>
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" asChild>
                        <Link href={`/recordings/${r.id}`} aria-label={`Open ${r.fileName}`}>
                          <ChevronRight />
                        </Link>
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
