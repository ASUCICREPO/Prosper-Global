'use client';

import { useEffect } from 'react';
import { ErrorFallback } from '@/components/shared/error-boundary';

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[RouteError]', error);
  }, [error]);

  return <ErrorFallback onRetry={reset} />;
}
