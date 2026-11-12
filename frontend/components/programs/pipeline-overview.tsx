'use client';

/**
 * PipelineOverview — Figma "Pipeline" card on the program page: how many of the
 * program's files have passed each step, with a step card per stage.
 */

import { Progress } from '@/components/ui/progress';
import { DESIGN_STEPS, POLL_INTERVAL_MS, isProcessed, isTerminal } from '@/lib/constants/pipeline';
import type { Recording } from '@/types';

function stepCounts(recordings: Recording[], stage: string) {
  let done = 0;
  let running = 0;
  for (const r of recordings) {
    const status = r.stages.find((s) => s.name === stage)?.status;
    if (status === 'complete') done += 1;
    else if (status === 'in-progress') running += 1;
  }
  return { done, running };
}

export default function PipelineOverview({ recordings, languages }: { recordings: Recording[]; languages: string }) {
  const total = recordings.length;
  const processed = recordings.filter((r) => isProcessed(r.status)).length;
  const processing = recordings.filter((r) => !isTerminal(r.status) && !isProcessed(r.status)).length;
  const failed = recordings.filter((r) => r.status === 'failed').length;

  return (
    <section aria-label="Pipeline" className="mb-7 rounded-lg border bg-card p-5" data-testid="pipeline-overview">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">
          Pipeline · {processed} of {total} file{total === 1 ? '' : 's'} processed
        </h2>
        <p className="text-[13px] text-muted-foreground">
          {processing > 0
            ? `${processing} processing · checking for updates every ${POLL_INTERVAL_MS.list / 1000} seconds`
            : failed > 0
              ? `${failed} failed`
              : 'All files finished'}
        </p>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {DESIGN_STEPS.map((step, i) => {
          const { done, running } = stepCounts(recordings, step.stage);
          const isSummary = step.stage === 'Report';
          const base = isSummary ? processed : total;
          return (
            <li key={step.stage} className="flex flex-col gap-2.5 rounded-md border border-divider bg-subtle p-3.5">
              <div className="flex items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-card">{i + 1}</span>
                <span className="text-sm font-semibold">{step.title}</span>
              </div>
              <p className="text-xs leading-[1.4] text-muted-foreground">
                {step.stage === 'Translate' && languages ? `${languages} → English` : step.tool}
              </p>
              <Progress value={base ? (done / base) * 100 : 0} label={`${step.title} progress`} />
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-[13px]">
                  {done} / {base}
                </span>
                {running > 0 && !isSummary && <span className="text-xs text-info">{running} in progress</span>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
