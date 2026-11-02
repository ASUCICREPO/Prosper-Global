'use client';

/**
 * ReportViewer
 *
 * Fetches a single report and renders its HTML content in a sandboxed iframe.
 * Includes metadata header, back navigation, and a placeholder PDF download button.
 */

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { FiArrowLeft, FiDownload, FiFileText } from 'react-icons/fi';
import { useReports } from '@/hooks/use-reports';

interface ReportViewerProps {
  reportId: string;
}

function formatDate(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export default function ReportViewer({ reportId }: ReportViewerProps) {
  const router = useRouter();
  const { reportDetail, detailLoading, detailError, getReportDetail } = useReports();

  useEffect(() => {
    if (reportId) {
      getReportDetail(reportId);
    }
  }, [reportId, getReportDetail]);

  // Loading state
  if (detailLoading) {
    return (
      <div data-testid="report-viewer" className="space-y-4">
        <div className="h-8 w-48 animate-pulse rounded bg-neutral-200 dark:bg-neutral-700" />
        <div className="h-64 animate-pulse rounded-lg border border-neutral-200 bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800" />
      </div>
    );
  }

  // Error state
  if (detailError) {
    return (
      <div data-testid="report-viewer">
        <button
          type="button"
          onClick={() => router.push('/reports')}
          data-testid="back-btn"
          className="mb-4 flex h-11 min-h-[44px] items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
          aria-label="Back to reports list"
        >
          <FiArrowLeft className="h-4 w-4" />
          Back to Reports
        </button>
        <div
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"
          role="alert"
        >
          {detailError}
        </div>
      </div>
    );
  }

  // No data yet
  if (!reportDetail) {
    return (
      <div data-testid="report-viewer" className="p-8 text-center text-neutral-500">
        Report not found.
      </div>
    );
  }

  return (
    <div data-testid="report-viewer">
      {/* Navigation & actions */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => router.push('/reports')}
          data-testid="back-btn"
          className="flex h-11 min-h-[44px] items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
          aria-label="Back to reports list"
        >
          <FiArrowLeft className="h-4 w-4" />
          Back to Reports
        </button>

        <button
          type="button"
          onClick={() => alert('PDF export coming soon')}
          data-testid="download-pdf-btn"
          className="flex h-11 min-h-[44px] items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-dark"
          aria-label="Download report as PDF"
        >
          <FiDownload className="h-4 w-4" />
          Download PDF
        </button>
      </div>

      {/* Report metadata header */}
      <div className="mb-4 rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-700 dark:bg-neutral-800">
        <div className="flex items-start gap-3">
          <FiFileText className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
              {reportDetail.location}
            </h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Generated {formatDate(reportDetail.generatedAt)}
            </p>
            {reportDetail.summary && (
              <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
                {reportDetail.summary}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Sandboxed iframe for report HTML */}
      <div className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-700">
        <iframe
          data-testid="report-iframe"
          src={reportDetail.htmlUrl}
          sandbox="allow-same-origin"
          title={`Report for ${reportDetail.location}`}
          className="h-[600px] w-full bg-white"
          loading="lazy"
        />
      </div>
    </div>
  );
}
