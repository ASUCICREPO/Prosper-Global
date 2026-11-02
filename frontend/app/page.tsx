'use client';

/**
 * Dashboard page (/)
 *
 * Shows summary stat cards driven by API data, recent uploads section
 * with pipeline status, and a quick-upload button.
 */

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { FiUpload, FiRefreshCw } from 'react-icons/fi';
import { getReports } from '@/lib/api';
import type { Report, ApiError } from '@/types';

interface StatCardProps {
  testId: string;
  label: string;
  value: number;
  color: string;
  href?: string;
}

function StatCard({ testId, label, value, color, href }: StatCardProps) {
  const content = (
    <div
      data-testid={testId}
      className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm transition-colors hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:hover:bg-neutral-700/30"
    >
      <p className="text-sm font-medium text-neutral-500 dark:text-neutral-400">
        {label}
      </p>
      <p className={`mt-2 text-3xl font-bold ${color}`}>{value}</p>
    </div>
  );

  if (href) {
    return <Link href={href}>{content}</Link>;
  }
  return content;
}

export default function DashboardPage() {
  const [reports, setReports] = useState<Report[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDashboardData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getReports();
      setReports(data);
    } catch (err: unknown) {
      const apiError = err as ApiError;
      setError(apiError.message ?? 'Failed to load dashboard data.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // Derive stats from reports
  const stats = {
    total: reports.length,
    inProgress: 0,
    completed: reports.length,
    failed: 0,
  };

  return (
    <div data-testid="dashboard">
      {/* Page header */}
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
            Dashboard
          </h1>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Overview of your ACoRN assessments
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchDashboardData}
            disabled={isLoading}
            data-testid="dashboard-refresh-btn"
            className="flex h-11 min-h-[44px] items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
            aria-label="Refresh dashboard"
          >
            <FiRefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <Link
            href="/upload"
            data-testid="quick-upload-btn"
            className="flex h-11 min-h-[44px] items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white transition-colors hover:bg-primary-dark"
          >
            <FiUpload className="h-4 w-4" />
            Quick Upload
          </Link>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div
          className="mb-6 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"
          role="alert"
        >
          {error}
        </div>
      )}

      {/* Stat cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          testId="stat-total"
          label="Total Assessments"
          value={stats.total}
          color="text-neutral-900 dark:text-neutral-100"
          href="/pipeline"
        />
        <StatCard
          testId="stat-in-progress"
          label="In Progress"
          value={stats.inProgress}
          color="text-primary"
          href="/pipeline"
        />
        <StatCard
          testId="stat-completed"
          label="Completed"
          value={stats.completed}
          color="text-success"
          href="/reports"
        />
        <StatCard
          testId="stat-failed"
          label="Failed"
          value={stats.failed}
          color="text-error"
          href="/pipeline"
        />
      </div>

      {/* Recent reports section */}
      <section className="mt-8">
        <h2 className="mb-4 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
          Recent Reports
        </h2>

        {isLoading && reports.length === 0 && (
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-14 animate-pulse rounded-lg border border-neutral-200 bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800"
              />
            ))}
          </div>
        )}

        {!isLoading && reports.length === 0 && (
          <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center dark:border-neutral-700 dark:bg-neutral-800">
            <p className="text-neutral-500 dark:text-neutral-400">
              No assessments yet.{' '}
              <Link
                href="/upload"
                className="font-medium text-primary hover:underline"
              >
                Upload your first audio file
              </Link>{' '}
              to get started.
            </p>
          </div>
        )}

        {reports.length > 0 && (
          <div className="space-y-2">
            {reports.slice(0, 5).map((report) => (
              <Link
                key={report.id}
                href={`/reports/${report.id}`}
                className="flex items-center justify-between rounded-lg border border-neutral-200 bg-white p-4 transition-colors hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:hover:bg-neutral-700/30"
              >
                <div>
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    {report.location}
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    {new Date(report.generatedAt).toLocaleDateString()}
                  </p>
                </div>
                <span className="text-xs text-neutral-400">→</span>
              </Link>
            ))}
            {reports.length > 5 && (
              <Link
                href="/reports"
                className="block text-center text-sm font-medium text-primary hover:underline"
              >
                View all {reports.length} reports
              </Link>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
