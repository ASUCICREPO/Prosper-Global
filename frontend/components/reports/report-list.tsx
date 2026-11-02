'use client';

/**
 * ReportList
 *
 * Displays reports in a table on desktop and card layout on mobile.
 * Clicking a row navigates to the report detail page.
 */

import { useRouter } from 'next/navigation';
import { FiFileText, FiRefreshCw, FiInbox } from 'react-icons/fi';
import { useReports } from '@/hooks/use-reports';

function formatDate(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen).trimEnd() + '…';
}

export default function ReportList() {
  const { reports, isLoading, error, refresh } = useReports();
  const router = useRouter();

  return (
    <div data-testid="report-list">
      {/* Toolbar */}
      <div className="mb-4 flex items-center justify-between">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {reports.length} report{reports.length !== 1 ? 's' : ''} available
        </p>
        <button
          type="button"
          onClick={refresh}
          disabled={isLoading}
          data-testid="reports-refresh-btn"
          className="flex h-11 min-h-[44px] items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
          aria-label="Refresh reports"
        >
          <FiRefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Error */}
      {error && (
        <div
          className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"
          role="alert"
        >
          {error}
        </div>
      )}

      {/* Loading skeleton */}
      {isLoading && reports.length === 0 && (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-16 animate-pulse rounded-lg border border-neutral-200 bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800"
            />
          ))}
        </div>
      )}

      {/* Empty state */}
      {!isLoading && reports.length === 0 && !error && (
        <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center dark:border-neutral-700 dark:bg-neutral-800">
          <FiInbox className="mx-auto mb-3 h-10 w-10 text-neutral-300 dark:text-neutral-600" aria-hidden="true" />
          <p className="text-neutral-500 dark:text-neutral-400">
            No reports generated yet. Complete a pipeline run to generate reports.
          </p>
        </div>
      )}

      {/* Desktop table */}
      {reports.length > 0 && (
        <>
          <div className="hidden overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-800 md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-left dark:border-neutral-700 dark:bg-neutral-800/50">
                  <th className="px-4 py-3 font-medium text-neutral-600 dark:text-neutral-400">
                    Location
                  </th>
                  <th className="px-4 py-3 font-medium text-neutral-600 dark:text-neutral-400">
                    Date
                  </th>
                  <th className="px-4 py-3 font-medium text-neutral-600 dark:text-neutral-400">
                    Summary
                  </th>
                </tr>
              </thead>
              <tbody>
                {reports.map((report) => (
                  <tr
                    key={report.id}
                    data-testid={`report-row-${report.id}`}
                    onClick={() => router.push(`/reports/${report.id}`)}
                    className="cursor-pointer border-b border-neutral-100 transition-colors last:border-b-0 hover:bg-neutral-50 dark:border-neutral-700/50 dark:hover:bg-neutral-700/30"
                    role="link"
                    tabIndex={0}
                    aria-label={`View report for ${report.location}`}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') router.push(`/reports/${report.id}`);
                    }}
                  >
                    <td className="px-4 py-3 font-medium text-neutral-900 dark:text-neutral-100">
                      <div className="flex items-center gap-2">
                        <FiFileText className="h-4 w-4 text-primary" aria-hidden="true" />
                        {report.location}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-neutral-600 dark:text-neutral-400">
                      {formatDate(report.generatedAt)}
                    </td>
                    <td className="px-4 py-3 text-neutral-500 dark:text-neutral-400">
                      {truncate(report.summary, 80)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-3 md:hidden">
            {reports.map((report) => (
              <div
                key={report.id}
                data-testid={`report-row-${report.id}`}
                onClick={() => router.push(`/reports/${report.id}`)}
                className="cursor-pointer rounded-lg border border-neutral-200 bg-white p-4 transition-colors hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:hover:bg-neutral-700/30"
                role="link"
                tabIndex={0}
                aria-label={`View report for ${report.location}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') router.push(`/reports/${report.id}`);
                }}
              >
                <div className="mb-1 flex items-center gap-2">
                  <FiFileText className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span className="font-medium text-neutral-900 dark:text-neutral-100">
                    {report.location}
                  </span>
                </div>
                <p className="mb-1 text-xs text-neutral-500 dark:text-neutral-400">
                  {formatDate(report.generatedAt)}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {truncate(report.summary, 100)}
                </p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
