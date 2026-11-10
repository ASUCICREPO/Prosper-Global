/**
 * Recording service — status and redacted transcript of one uploaded audio file.
 */

import { apiClient } from '@/lib/api-client';
import type { Recording, RecordingTranscript } from '@/types';

export function getRecording(recordingId: string): Promise<Recording> {
  return apiClient.get<Recording>(`/status/${encodeURIComponent(recordingId)}`);
}

export function getTranscript(recordingId: string): Promise<RecordingTranscript> {
  return apiClient.get<RecordingTranscript>(`/recordings/${encodeURIComponent(recordingId)}/transcript`);
}
