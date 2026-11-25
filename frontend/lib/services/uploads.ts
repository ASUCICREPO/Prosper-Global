/**
 * Upload service — presigned S3 upload into a program + pipeline start.
 *
 * Decision: browser uploads straight to S3 via a presigned URL | no API Gateway
 * payload limit and no Lambda in the data path for large audio files.
 */

import { getRecording } from '@/lib/services/recordings';
import { apiClient, ApiError } from '@/lib/api-client';
import { timestampedFileName } from '@/lib/utils';
import type { UploadMetadata } from '@/types';

interface PresignResponse {
  assessmentId: string;
  programId: string;
  uploadUrl: string;
  s3Key: string;
}

/** New id for files uploaded together (one report version per batch). */
export function newBatchId(): string {
  return crypto.randomUUID();
}

/** Names sent in this session, so two files with the same name never get the same stamp. */
const usedNames = new Set<string>();

function uniqueFileName(name: string): string {
  const at = new Date();
  let candidate = timestampedFileName(name, at);
  while (usedNames.has(candidate)) {
    at.setSeconds(at.getSeconds() + 1);
    candidate = timestampedFileName(name, at);
  }
  usedNames.add(candidate);
  return candidate;
}

/**
 * Upload one audio file tagged with a program name and its upload batch.
 * Decision: the program is a tag | the first upload with a new name creates the
 * program; the same name (any case/spacing) always lands in the same program.
 * The stored file name starts with the upload date and time, so names are unique.
 */
export async function uploadRecording(
  file: File,
  programName: string,
  metadata: UploadMetadata,
  batchId: string,
): Promise<{ recordingId: string; programId: string }> {
  const contentType = file.type || 'audio/mpeg';
  const { assessmentId, programId, uploadUrl } = await apiClient.post<PresignResponse>('/upload', {
    programName,
    batchId,
    fileName: uniqueFileName(file.name),
    contentType,
    metadata,
  });

  let s3Response: Response;
  try {
    s3Response = await fetch(uploadUrl, {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': contentType },
    });
  } catch {
    throw new ApiError('The upload was interrupted. Check your connection and upload this file again.');
  }
  if (!s3Response.ok) {
    throw new ApiError('Failed to upload file to storage. Please try again.', s3Response.status);
  }
  return { recordingId: assessmentId, programId };
}

/** Start the processing pipeline for an uploaded recording. Idempotent on the server
 *  (the run is named after the recording), so retries never start a second pipeline. */
export function startPipeline(recordingId: string): Promise<{ executionArn: string; alreadyStarted?: boolean }> {
  return apiClient.post('/pipeline/start', { assessmentId: recordingId }, { retry: true });
}

/**
 * Start processing; if the reply is lost, ask the server whether it started anyway.
 * Returns true when processing is running (or already done), false when it did not start.
 */
export async function startPipelineSafely(recordingId: string): Promise<boolean> {
  try {
    await startPipeline(recordingId);
    return true;
  } catch {
    // The request may have succeeded even though the reply never arrived. Ask the server;
    // the pipeline's first step moves the recording past 'uploaded' within seconds.
    for (const waitMs of [0, 5_000]) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      try {
        if ((await getRecording(recordingId)).status !== 'uploaded') return true;
      } catch {
        // keep checking
      }
    }
    return false;
  }
}
