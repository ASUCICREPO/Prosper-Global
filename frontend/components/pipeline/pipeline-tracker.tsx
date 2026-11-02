'use client';

/**
 * PipelineTracker
 *
 * Displays assessment cards with a 7-stage pipeline visualization.
 * Uses usePipelineStatus hook for 10s auto-polling.
 * Each card is expandable to show stage timestamps and duration.
 */

import { useState } from 'react';
import { FiRefreshCw, FiChevronDown, FiChevronUp, FiArrowRight, FiInbox } from 'react-icons/fi';
import { usePipelineStatus } from '@/hooks/use-pipeline-status';
import StageBadge from '@/components/pipeline/stage-badge';
import type { Assessment, PipelineStage } from '@/types';

/** The 7 ACoRN pipeline stage names in order */
const PIPELINE_STAGES = [
  'Upload',
  'Transcribe',
  'Translate',
  'Redact',
  'Extract',
  'Aggregate',
  'Report',
];

interface PipelineTrackerProps {
  /** Assessment IDs to track. If null/empty, shows empty state. */
  assessmentIds?: string[] | null;
}

function formatDuration(start?: string, end?: string): string {
  if (!start) return '—';
  const startMs = new Date(start).getTime();
  const endMs = end ? new Date(end).getTime() : Date.now();
  const diffSec = Math.round((endMs - startMs) / 1000);
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${secs}s`;
}

function formatTimestamp(ts?: string): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function AssessmentCard({ assessment }: { assessment: Assessment }) {
  const [expanded, setExpanded] = useState(false);

  // Build a map from stage name to the actual stage data
  const stageMap = new Map<string, PipelineStage>();
  for (const s of assessment.stages) {
    stageMap.set(s.name, s);
  }

  // Ensure we have all 7 stages (use defaults for missing ones)
  const stages: PipelineStage[] = PIPELINE_STAGES.map(
    (name) =>
      stageMap.get(name) ?? { name, status: 'pending' as const },
  );

  return (
    <div
      data-testid={`assessment-card-${assessment.id}`}
      className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-700 dark:bg-neutral-800"
    >
      {/* Card header */}
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {assessment.id}
          </h3>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {assessment.location} · {assessment.language} · {assessment.interviewer}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          data-testid={`assessment-expand-${assessment.id}`}
          className="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-700"
          aria-label={expanded ? 'Collapse stage details' : 'Expand stage details'}
          aria-expanded={expanded}
        >
          {expanded ? <FiChevronUp className="h-5 w-5" /> : <FiChevronDown className="h-5 w-5" />}
        </button>
      </div>

      {/* Pipeline visualization — horizontal with arrows */}
      <div className="flex items-center gap-1 overflow-x-auto pb-2" role="list" aria-label="Pipeline stages">
        {stages.map((stage, idx) => (
          <div key={stage.name} className="flex items-center" role="listitem">
            <StageBadge stage={stage} />
            {idx < stages.length - 1 && (
              <FiArrowRight
                className="mx-1 h-3 w-3 shrink-0 text-neutral-300 dark:text-neutral-600"
                aria-hidden="true"
              />
            )}
          </div>
        ))}
      </div>

      {/* Expanded details */}
      {expanded && (
        <div className="mt-3 border-t border-neutral-100 pt-3 dark:border-neutral-700">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-neutral-500 dark:text-neutral-400">
                <th className="py-1 pr-3 font-medium">Stage</th>
                <th className="py-1 pr-3 font-medium">Status</th>
                <th className="py-1 pr-3 font-medium">Started</th>
                <th className="py-1 pr-3 font-medium">Completed</th>
                <th className="py-1 font-medium">Duration</th>
              </tr>
            </thead>
            <tbody>
              {stages.map((stage) => (
                <tr
                  key={stage.name}
                  className="border-t border-neutral-50 dark:border-neutral-700/50"
                >
                  <td className="py-1.5 pr-3 font-medium text-neutral-700 dark:text-neutral-300">
                    {stage.name}
                  </td>
                  <td className="py-1.5 pr-3 capitalize text-neutral-600 dark:text-neutral-400">
                    {stage.status}
                  </td>
                  <td className="py-1.5 pr-3 text-neutral-500 dark:text-neutral-400">
                    {formatTimestamp(stage.startedAt)}
                  </td>
                  <td className="py-1.5 pr-3 text-neutral-500 dark:text-neutral-400">
                    {formatTimestamp(stage.completedAt)}
                  </td>
                  <td className="py-1.5 text-neutral-500 dark:text-neutral-400">
                    {stage.status !== 'pending'
                      ? formatDuration(stage.startedAt, stage.completedAt)
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function PipelineTracker({ assessmentIds }: PipelineTrackerProps) {
  const { assessments, isLoading, error, refresh } = usePipelineStatus(
    assessmentIds ?? null,
  );

  return (
    <div data-testid="pipeline-tracker">
      {/* Toolbar */}
      <div className="mb-4 flex items-center justify-between">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {assessments.length > 0
            ? `Tracking ${assessments.length} assessment${assessments.length > 1 ? 's' : ''} · Auto-refreshes every 10s`
            : 'Enter assessment IDs to track pipeline progress'}
        </p>
        <button
          type="button"
          onClick={refresh}
          disabled={isLoading}
          data-testid="pipeline-refresh-btn"
          className="flex h-11 min-h-[44px] items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
          aria-label="Refresh pipeline status"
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

      {/* Assessment cards or empty state */}
      {assessments.length > 0 ? (
        <div className="space-y-4">
          {assessments.map((assessment) => (
            <AssessmentCard key={assessment.id} assessment={assessment} />
          ))}
        </div>
      ) : (
        !isLoading && (
          <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center dark:border-neutral-700 dark:bg-neutral-800">
            <FiInbox className="mx-auto mb-3 h-10 w-10 text-neutral-300 dark:text-neutral-600" aria-hidden="true" />
            <p className="text-neutral-500 dark:text-neutral-400">
              No assessments being tracked. Upload an audio file to start the pipeline.
            </p>
          </div>
        )
      )}

      {/* Loading skeleton */}
      {isLoading && assessments.length === 0 && (
        <div className="space-y-4">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-28 animate-pulse rounded-lg border border-neutral-200 bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800"
            />
          ))}
        </div>
      )}
    </div>
  );
}
