'use client';

/** /reports/view?programId=…&reportId=… — one report version. */

import QueryPage from '@/components/layout/query-page';
import ReportViewer from '@/components/reports/report-viewer';

export default function ReportViewPage() {
  return (
    <QueryPage
      render={(p) => (
        <ReportViewer key={p.get('reportId')} programId={p.get('programId') ?? ''} reportId={p.get('reportId') ?? ''} />
      )}
    />
  );
}
