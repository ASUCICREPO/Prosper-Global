'use client';

/**
 * RecordingsTable — Figma "Audio files" card: file, location, uploader, uploaded,
 * per-file pipeline dots and status pill, with a location filter.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Inbox, UploadCloud } from 'lucide-react';
import { PipelineDots, RecordingStatusBadge } from '@/components/recordings/recording-status';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/input';
import { formatShortDateTime } from '@/lib/utils';
import type { ProgramDetail } from '@/types';
import { recordingHref, uploadHref } from '@/lib/routes';

const TH = 'px-3 py-3 text-left text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase first:pl-5 last:pr-5';

export default function RecordingsTable({ program }: { program: ProgramDetail }) {
  const [location, setLocation] = useState('');
  const recordings = useMemo(
    () => (location ? program.recordings.filter((r) => r.location === location) : program.recordings),
    [program.recordings, location],
  );
  const uploadLink = uploadHref(program.id);

  if (program.recordings.length === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title="No audio files yet"
        description="Upload interview recordings to this program. Each one is transcribed, translated, anonymized and added to the summary report."
        action={
          <Button asChild>
            <Link href={uploadLink}>
              <UploadCloud /> Upload audio
            </Link>
          </Button>
        }
      />
    );
  }

  return (
    <section aria-label="Audio files" className="overflow-hidden rounded-lg border bg-card" data-testid="recordings-table">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
        <h2 className="text-base font-semibold">Audio files</h2>
        {program.locations.length > 1 && (
          <div className="flex items-center gap-2">
            <label htmlFor="recording-location-filter" className="text-[13px] text-muted-foreground">
              Location
            </label>
            <Select id="recording-location-filter" value={location} onChange={(e) => setLocation(e.target.value)} className="h-9 w-52">
              <option value="">All ({program.recordings.length})</option>
              {program.locations.map((loc) => (
                <option key={loc} value={loc}>
                  {loc} ({program.recordings.filter((r) => r.location === loc).length})
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="border-b">
              <th className={TH}>File</th>
              <th className={TH}>Location</th>
              <th className={TH}>Uploaded by</th>
              <th className={TH}>Uploaded</th>
              <th className={TH}>Transcribe · Translate · Anonymize · Report</th>
              <th className={TH}>Status</th>
            </tr>
          </thead>
          <tbody>
            {recordings.map((r) => (
              <tr key={r.id} className="border-b border-muted last:border-b-0 hover:bg-subtle" data-testid={`recording-row-${r.id}`}>
                <td className="max-w-64 py-3.5 pr-3 pl-5">
                  <Link href={recordingHref(r.id)} className="block truncate font-mono text-sm font-medium text-primary hover:underline" title={r.fileName}>
                    {r.fileName}
                  </Link>
                </td>
                <td className="max-w-44 truncate px-3 py-3.5 text-muted-foreground" title={r.location}>
                  {r.location || '—'}
                </td>
                <td className="max-w-40 truncate px-3 py-3.5 text-muted-foreground">{r.uploadedBy || '—'}</td>
                <td className="px-3 py-3.5 whitespace-nowrap text-muted-foreground">{formatShortDateTime(r.createdAt)}</td>
                <td className="px-3 py-3.5">
                  <PipelineDots recording={r} />
                </td>
                <td className="py-3.5 pr-5 pl-3">
                  <Link href={recordingHref(r.id)} className="rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30">
                    <RecordingStatusBadge recording={r} />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
