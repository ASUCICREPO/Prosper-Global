/**
 * Reports (/reports) — consolidated reports across programs.
 */

import { PageHeader } from '@/components/layout/page-header';
import ReportList from '@/components/reports/report-list';

export default function ReportsPage() {
  return (
    <div data-testid="reports-page">
      <PageHeader title="Reports" description="Consolidated needs reports by program and location, with every previous version." />
      <ReportList />
    </div>
  );
}
