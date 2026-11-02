'use client';

/**
 * Report detail page (/reports/[reportId])
 *
 * Wraps the ReportViewer component, passing the reportId from the URL.
 */

import { useParams } from 'next/navigation';
import ReportViewer from '@/components/reports/report-viewer';

export default function ReportDetailPage() {
  const params = useParams<{ reportId: string }>();

  return (
    <div data-testid="report-detail-page">
      <ReportViewer reportId={params.reportId} />
    </div>
  );
}
