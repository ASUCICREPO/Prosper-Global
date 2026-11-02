'use client';

/**
 * Pipeline page (/pipeline)
 *
 * Will wrap the PipelineTracker component from FEAT-003.
 * Placeholder content for now so the build passes.
 */

export default function PipelinePage() {
  return (
    <div data-testid="pipeline-page">
      <h1 className="mb-4 text-2xl font-bold text-neutral-900 dark:text-neutral-100">
        Pipeline Status
      </h1>
      <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center dark:border-neutral-700 dark:bg-neutral-800">
        <p className="text-neutral-500 dark:text-neutral-400">
          Pipeline tracker component pending
        </p>
      </div>
    </div>
  );
}
