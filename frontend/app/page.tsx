'use client';

/**
 * Dashboard page (/)
 *
 * Shows summary stat cards, recent uploads section, and a quick-upload button.
 * Data is placeholder for now — FEAT-003 will wire real API calls.
 */

import Link from 'next/link';
import { FiUpload } from 'react-icons/fi';

interface StatCardProps {
  testId: string;
  label: string;
  value: number;
  color: string;
}

function StatCard({ testId, label, value, color }: StatCardProps) {
  return (
    <div
      data-testid={testId}
      className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm dark:border-neutral-700 dark:bg-neutral-800"
    >
      <p className="text-sm font-medium text-neutral-500 dark:text-neutral-400">
        {label}
      </p>
      <p className={`mt-2 text-3xl font-bold ${color}`}>{value}</p>
    </div>
  );
}

export default function DashboardPage() {
  // Placeholder data — will be replaced with real API calls in FEAT-003
  const stats = {
    total: 0,
    inProgress: 0,
    completed: 0,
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
        <Link
          href="/upload"
          data-testid="quick-upload-btn"
          className="flex h-11 min-h-[44px] items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white transition-colors hover:bg-primary-dark"
        >
          <FiUpload className="h-4 w-4" />
          Quick Upload
        </Link>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          testId="stat-total"
          label="Total Assessments"
          value={stats.total}
          color="text-neutral-900 dark:text-neutral-100"
        />
        <StatCard
          testId="stat-in-progress"
          label="In Progress"
          value={stats.inProgress}
          color="text-primary"
        />
        <StatCard
          testId="stat-completed"
          label="Completed"
          value={stats.completed}
          color="text-success"
        />
        <StatCard
          testId="stat-failed"
          label="Failed"
          value={stats.failed}
          color="text-error"
        />
      </div>

      {/* Recent uploads section */}
      <section className="mt-8">
        <h2 className="mb-4 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
          Recent Uploads
        </h2>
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
      </section>
    </div>
  );
}
