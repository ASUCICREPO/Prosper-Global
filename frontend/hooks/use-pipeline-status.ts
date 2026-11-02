'use client';

/**
 * usePipelineStatus hook
 *
 * Polls assessment status every 10 seconds for active assessments.
 * Accepts a single assessmentId or an array.
 * Stops polling when all assessments are complete or failed.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { getStatus } from '@/lib/api';
import type { Assessment, ApiError } from '@/types';

const POLL_INTERVAL_MS = 10_000;

interface UsePipelineStatusReturn {
  assessments: Assessment[];
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
}

export function usePipelineStatus(
  assessmentIds: string | string[] | null,
): UsePipelineStatusReturn {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const ids = assessmentIds
    ? Array.isArray(assessmentIds)
      ? assessmentIds
      : [assessmentIds]
    : [];

  const fetchStatuses = useCallback(async () => {
    if (ids.length === 0) return;

    setIsLoading(true);
    setError(null);

    try {
      const results = await Promise.all(ids.map((id) => getStatus(id)));
      setAssessments(results);
    } catch (err: unknown) {
      const apiError = err as ApiError;
      setError(apiError.message ?? 'Failed to fetch pipeline status.');
    } finally {
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(ids)]);

  // Initial fetch
  useEffect(() => {
    fetchStatuses();
  }, [fetchStatuses]);

  // Polling: only poll if there are active (non-terminal) assessments
  useEffect(() => {
    if (ids.length === 0) return;

    const allTerminal = assessments.length > 0 && assessments.every(
      (a) => a.status === 'complete' || a.status === 'failed',
    );

    if (allTerminal) {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      return;
    }

    intervalRef.current = setInterval(fetchStatuses, POLL_INTERVAL_MS);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [fetchStatuses, assessments, ids.length]);

  return { assessments, isLoading, error, refresh: fetchStatuses };
}
