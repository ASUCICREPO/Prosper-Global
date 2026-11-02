'use client';

/**
 * Reports page (/reports)
 *
 * Wraps the ReportList component showing all generated reports.
 */

import { FiFileText } from 'react-icons/fi';
import ReportList from '@/components/reports/report-list';

export default function ReportsPage() {
  return (
    <div data-testid="reports-page">
      <div className="mb-6 flex items-center gap-3">
        <FiFileText className="h-6 w-6 text-primary" aria-hidden="true" />
        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
          Reports
        </h1>
      </div>
      <ReportList />
    </div>
  );
}
