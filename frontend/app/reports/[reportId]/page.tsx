'use client';

/**
 * Report detail page (/reports/[reportId])
 *
 * Will wrap the ReportViewer component from FEAT-003.
 * Placeholder content for now so the build passes.
 */

import { useParams } from 'next/navigation';

export default function ReportDetailPage() {
  const params = useParams<{ reportId: string }>();

  return (
    <div data-testid="report-detail-page">
      <h1 className="mb-4 text-2xl font-bold text-neutral-900 dark:text-neutral-100">
        Report Detail
      </h1>
      <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center dark:border-neutral-700 dark:bg-neutral-800">
        <p className="text-neutral-500 dark:text-neutral-400">
          Report viewer for <code>{params.reportId}</code> &mdash; component
          pending
        </p>
      </div>
    </div>
  );
}
