'use client';

/**
 * QueryPage — reads IDs from the query string for statically exported pages.
 * useSearchParams needs a Suspense boundary in a static build.
 */

import { Suspense, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import Loading from '@/app/loading';

function Inner({ render }: { render: (params: URLSearchParams) => ReactNode }) {
  return <>{render(useSearchParams())}</>;
}

export default function QueryPage({ render }: { render: (params: URLSearchParams) => ReactNode }) {
  return (
    <Suspense fallback={<Loading />}>
      <Inner render={render} />
    </Suspense>
  );
}
