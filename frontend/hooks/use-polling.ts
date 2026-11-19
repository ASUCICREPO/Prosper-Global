'use client';

/**
 * usePolling — load data once, then re-poll every `intervalMs` while `shouldPoll(data)`
 * is true. Keeps the last good data on transient errors.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, isApiError } from '@/lib/api-client';

interface PollingResult<T> {
  data: T | null;
  isLoading: boolean;
  error: string | null;
  notFound: boolean;
  refresh: () => Promise<void>;
}

export function usePolling<T>(
  key: string | null,
  load: () => Promise<T>,
  { intervalMs, shouldPoll }: { intervalMs: number; shouldPoll: (data: T) => boolean },
): PollingResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(!!key);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Keep the latest callbacks without re-triggering effects
  const loadRef = useRef(load);
  const shouldPollRef = useRef(shouldPoll);
  loadRef.current = load;
  shouldPollRef.current = shouldPoll;

  const refresh = useCallback(async () => {
    if (!key) return;
    try {
      const next = await loadRef.current();
      setData(next);
      setError(null);
      setNotFound(false);
    } catch (err) {
      if (isApiError(err) && err.status === 404) setNotFound(true);
      else setError(errorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, [key]);

  useEffect(() => {
    setData(null);
    setIsLoading(!!key);
    refresh();
  }, [key, refresh]);

  const polling = data !== null && shouldPollRef.current(data);
  useEffect(() => {
    if (!key || !polling) return;
    const timer = setInterval(refresh, intervalMs);
    return () => clearInterval(timer);
  }, [key, polling, intervalMs, refresh]);

  return { data, isLoading, error, notFound, refresh };
}
