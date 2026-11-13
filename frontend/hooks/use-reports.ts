'use client';

/**
 * Report hooks:
 * - useProgramReports(programId) — every version of a program's reports
 * - useAllReports(filters)       — reports across programs
 * - useReportHtml(programId, id) — one report's HTML (once it is ready)
 *
 * Report lists refresh themselves every few seconds while any version is still being
 * written (status 'generating'), then stop.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api-client';
import { getReportHtml, listAllReports, listProgramReports } from '@/lib/services/reports';
import type { ProgramReport } from '@/types';

const GENERATING_POLL_MS = 5_000;

function useLoader<T>(key: string | null, load: () => Promise<T>, initial: T, pollWhile?: (data: T) => boolean) {
  const [data, setData] = useState<T>(initial);
  const [isLoading, setIsLoading] = useState(!!key);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  const fetchData = useCallback(
    async (quiet: boolean) => {
      if (!key) return;
      if (!quiet) {
        setIsLoading(true);
        setError(null);
      }
      try {
        setData(await loadRef.current());
        setError(null);
      } catch (err) {
        if (!quiet) setError(errorMessage(err, 'Could not load reports.'));
      } finally {
        if (!quiet) setIsLoading(false);
      }
    },
    [key],
  );

  const refresh = useCallback(() => fetchData(false), [fetchData]);

  useEffect(() => {
    void fetchData(false);
  }, [fetchData]);

  // Quiet refresh while something is still being generated
  const polling = !!pollWhile && pollWhile(data);
  useEffect(() => {
    if (!polling) return;
    const id = setInterval(() => void fetchData(true), GENERATING_POLL_MS);
    return () => clearInterval(id);
  }, [polling, fetchData]);

  return { data, isLoading, error, refresh };
}

const anyGenerating = (reports: ProgramReport[]) => reports.some((r) => r.status === 'generating');

export function useProgramReports(programId: string) {
  const { data, ...rest } = useLoader(
    programId ? `program:${programId}` : null,
    () => listProgramReports(programId),
    [] as ProgramReport[],
    anyGenerating,
  );
  return { reports: data, ...rest };
}

export function useAllReports(filters: { programId?: string }) {
  const key = `all:${filters.programId ?? ''}`;
  const { data, ...rest } = useLoader(key, () => listAllReports(filters), [] as ProgramReport[], anyGenerating);
  return { reports: data, ...rest };
}

/** The report's HTML; pass ready=false to wait (the API answers 409 until it is written). */
export function useReportHtml(programId: string, reportId: string, ready = true) {
  const { data, ...rest } = useLoader(ready ? `html:${programId}:${reportId}` : null, () => getReportHtml(programId, reportId), '');
  return { html: data, ...rest };
}
