/**
 * Recording service — status, per-file analysis and redacted transcript of one uploaded audio file.
 */

import { apiClient } from '@/lib/api-client';
import type { Recording, RecordingAnalysis, RecordingTranscript } from '@/types';

export function getRecording(recordingId: string): Promise<Recording> {
  return apiClient.get<Recording>(`/status/${encodeURIComponent(recordingId)}`);
}

export function getTranscript(recordingId: string): Promise<RecordingTranscript> {
  return apiClient.get<RecordingTranscript>(`/recordings/${encodeURIComponent(recordingId)}/transcript`);
}

/** Per-recording needs, summary and redaction counts (read-only view of the pipeline output). */
export function getAnalysis(recordingId: string): Promise<RecordingAnalysis> {
  return apiClient.get<RecordingAnalysis>(`/recordings/${encodeURIComponent(recordingId)}/analysis`);
}
