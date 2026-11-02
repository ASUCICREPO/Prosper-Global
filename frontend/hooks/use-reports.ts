'use client';

/**
 * useReports hook
 *
 * Fetches the report list and individual report details via the API client.
 */

import { useState, useEffect, useCallback } from 'react';
import { getReports, getReport } from '@/lib/api';
import type { Report, ApiError } from '@/types';

interface UseReportsReturn {
  reports: Report[];
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
  /** Fetch a single report by ID */
  reportDetail: Report | null;
  detailLoading: boolean;
  detailError: string | null;
  getReportDetail: (reportId: string) => void;
}

export function useReports(): UseReportsReturn {
  const [reports, setReports] = useState<Report[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reportDetail, setReportDetail] = useState<Report | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const fetchReports = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const data = await getReports();
      setReports(data);
    } catch (err: unknown) {
      const apiError = err as ApiError;
      setError(apiError.message ?? 'Failed to fetch reports.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const getReportDetail = useCallback((reportId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    setReportDetail(null);

    getReport(reportId)
      .then((data) => {
        setReportDetail(data);
      })
      .catch((err: unknown) => {
        const apiError = err as ApiError;
        setDetailError(apiError.message ?? 'Failed to fetch report.');
      })
      .finally(() => {
        setDetailLoading(false);
      });
  }, []);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  return {
    reports,
    isLoading,
    error,
    refresh: fetchReports,
    reportDetail,
    detailLoading,
    detailError,
    getReportDetail,
  };
}
