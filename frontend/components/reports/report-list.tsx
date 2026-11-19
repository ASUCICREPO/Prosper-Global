'use client';

/**
 * ReportList (/reports) — reports across all programs, filterable by program and
 * location, optionally showing only the latest version of each report.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { FileBarChart, FolderOpen, RefreshCw } from 'lucide-react';
import ReportVersionsTable, { latestPerScope } from '@/components/reports/report-versions-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Label, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { usePrograms } from '@/hooks/use-programs';
import { useAllReports } from '@/hooks/use-reports';
import { cn } from '@/lib/utils';

export default function ReportList() {
  const { data: programs } = usePrograms();
  const [programId, setProgramId] = useState('');
  const [location, setLocation] = useState('*'); // '*' any, '' all-locations reports, else a location
  const [latestOnly, setLatestOnly] = useState(true);
  const { reports, isLoading, error, refresh } = useAllReports({ programId: programId || undefined });

  const locations = useMemo(() => {
    const source = programId ? programs?.filter((p) => p.id === programId) : programs;
    return [...new Set((source ?? []).flatMap((p) => p.locations))].sort((a, b) => a.localeCompare(b));
  }, [programs, programId]);

  const latestIds = useMemo(() => latestPerScope(reports), [reports]);
  const visible = useMemo(() => {
    let list = latestOnly ? reports.filter((r) => latestIds.has(r.id)) : reports;
    if (location === '') list = list.filter((r) => r.scope === 'program');
    else if (location !== '*') {
      // Reports that include recordings from this location
      const wanted = location.toLowerCase();
      list = list.filter((r) => r.locations.some((l) => l.toLowerCase() === wanted));
    }
    return list;
  }, [reports, latestIds, latestOnly, location]);

  return (
    <div data-testid="report-list">
      <div className="mb-4 grid gap-3 sm:grid-cols-[repeat(2,minmax(0,16rem))_1fr] sm:items-end">
        <div>
          <Label htmlFor="filter-program">Program</Label>
          <Select
            id="filter-program"
            value={programId}
            onChange={(e) => {
              setProgramId(e.target.value);
              setLocation('*');
            }}
          >
            <option value="">All programs</option>
            {programs?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="filter-location">Location</Label>
          <Select id="filter-location" value={location} onChange={(e) => setLocation(e.target.value)}>
            <option value="*">Any location</option>
            <option value="">Whole-program reports only</option>
            {locations.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={latestOnly}
              onChange={(e) => setLatestOnly(e.target.checked)}
              className="size-4 accent-primary"
            />
            Latest versions only
          </label>
          <Button variant="outline" size="sm" onClick={refresh} disabled={isLoading} data-testid="reports-refresh-btn">
            <RefreshCw className={cn(isLoading && 'animate-spin')} /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {isLoading && reports.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} className="h-14" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={reports.length ? FileBarChart : FolderOpen}
          title={reports.length ? 'No reports match these filters' : 'No reports yet'}
          description={
            reports.length
              ? 'Try another program or location, or show older versions.'
              : 'A report is created automatically when all recordings in an upload have finished processing.'
          }
          action={
            !reports.length && (
              <Button asChild>
                <Link href="/programs">Go to programs</Link>
              </Button>
            )
          }
        />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">
            {visible.length} report{visible.length === 1 ? '' : 's'}
          </p>
          <ReportVersionsTable reports={visible} showProgram latestIds={latestIds} onChanged={() => void refresh()} />
        </>
      )}
    </div>
  );
}
