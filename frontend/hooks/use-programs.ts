'use client';

/**
 * Program and recording hooks.
 * - usePrograms()        — all programs
 * - useProgram(id)       — one program + recordings; polls while any recording is processing
 * - useRecording(id)     — one recording; polls until it is reported or failed
 * - useRecordingAnalysis(id, ready) — per-file analysis once the recording is processed
 */

import { useCallback } from 'react';
import { usePolling } from '@/hooks/use-polling';
import { POLL_INTERVAL_MS, isTerminal } from '@/lib/constants/pipeline';
import { getProgram, listPrograms } from '@/lib/services/programs';
import { getAnalysis, getRecording } from '@/lib/services/recordings';
import type { Program, ProgramDetail, Recording, RecordingAnalysis } from '@/types';

export function usePrograms() {
  return usePolling<Program[]>('programs', listPrograms, {
    intervalMs: POLL_INTERVAL_MS.list,
    shouldPoll: (programs) => programs.some((p) => (p.processingCount ?? 0) > 0),
  });
}

export function useProgram(programId: string) {
  const load = useCallback(() => getProgram(programId), [programId]);
  return usePolling<ProgramDetail>(programId || null, load, {
    intervalMs: POLL_INTERVAL_MS.list,
    shouldPoll: (program) => program.recordings.some((r) => !isTerminal(r.status)),
  });
}

export function useRecording(recordingId: string) {
  const load = useCallback(() => getRecording(recordingId), [recordingId]);
  return usePolling<Recording>(recordingId || null, load, {
    intervalMs: POLL_INTERVAL_MS.detail,
    shouldPoll: (recording) => !isTerminal(recording.status),
  });
}

export function useRecordingAnalysis(recordingId: string, ready: boolean) {
  const load = useCallback(() => getAnalysis(recordingId), [recordingId]);
  return usePolling<RecordingAnalysis>(ready && recordingId ? `analysis:${recordingId}` : null, load, {
    intervalMs: POLL_INTERVAL_MS.detail,
    shouldPoll: () => false,
  });
}
