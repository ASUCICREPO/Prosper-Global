'use client';

/**
 * Report hooks:
 * - useProgramReports(programId) — every version of a program's reports
 * - useAllReports(filters)       — reports across programs
 * - useReportHtml(programId, id) — one report's HTML
 */

import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '@/lib/api-client';
import { getReportHtml, listAllReports, listProgramReports } from '@/lib/services/reports';
import type { ProgramReport } from '@/types';

function useLoader<T>(key: string, load: () => Promise<T>, initial: T) {
  const [data, setData] = useState<T>(initial);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setData(await load());
    } catch (err) {
      setError(errorMessage(err, 'Could not load reports.'));
    } finally {
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { data, isLoading, error, refresh };
}

export function useProgramReports(programId: string) {
  const { data, ...rest } = useLoader(`program:${programId}`, () => listProgramReports(programId), [] as ProgramReport[]);
  return { reports: data, ...rest };
}

export function useAllReports(filters: { programId?: string }) {
  const key = `all:${filters.programId ?? ''}`;
  const { data, ...rest } = useLoader(key, () => listAllReports(filters), [] as ProgramReport[]);
  return { reports: data, ...rest };
}

export function useReportHtml(programId: string, reportId: string) {
  const { data, ...rest } = useLoader(`html:${programId}:${reportId}`, () => getReportHtml(programId, reportId), '');
  return { html: data, ...rest };
}
