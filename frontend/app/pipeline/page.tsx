'use client';

/**
 * Pipeline page (/pipeline)
 *
 * Wraps the PipelineTracker component. Tracks assessments from sessionStorage
 * (populated after upload) or shows empty state.
 */

import { useState, useEffect } from 'react';
import { FiActivity } from 'react-icons/fi';
import PipelineTracker from '@/components/pipeline/pipeline-tracker';

export default function PipelinePage() {
  const [trackedIds, setTrackedIds] = useState<string[]>([]);

  // Load tracked assessment IDs from sessionStorage
  useEffect(() => {
    try {
      const stored = sessionStorage.getItem('acorn_tracked_assessments');
      if (stored) {
        const parsed = JSON.parse(stored) as string[];
        if (Array.isArray(parsed)) {
          setTrackedIds(parsed);
        }
      }
    } catch {
      // sessionStorage not available or bad data — ignore
    }
  }, []);

  return (
    <div data-testid="pipeline-page">
      <div className="mb-6 flex items-center gap-3">
        <FiActivity className="h-6 w-6 text-primary" aria-hidden="true" />
        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
          Pipeline Status
        </h1>
      </div>
      <PipelineTracker assessmentIds={trackedIds.length > 0 ? trackedIds : null} />
    </div>
  );
}
