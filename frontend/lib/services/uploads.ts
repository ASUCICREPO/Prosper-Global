/**
 * Upload service — presigned S3 upload into a program + pipeline start.
 *
 * Decision: browser uploads straight to S3 via a presigned URL | no API Gateway
 * payload limit and no Lambda in the data path for large audio files.
 */

import { apiClient, ApiError } from '@/lib/api-client';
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

/**
 * Upload one audio file tagged with a program name and its upload batch.
 * Decision: the program is a tag | the first upload with a new name creates the
 * program; the same name (any case/spacing) always lands in the same program.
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
    fileName: file.name,
    contentType,
    metadata,
  });

  const s3Response = await fetch(uploadUrl, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': contentType },
  });
  if (!s3Response.ok) {
    throw new ApiError('Failed to upload file to storage. Please try again.', s3Response.status);
  }
  return { recordingId: assessmentId, programId };
}

/** Start the processing pipeline for an uploaded recording. */
export function startPipeline(recordingId: string): Promise<{ executionArn: string }> {
  return apiClient.post('/pipeline/start', { assessmentId: recordingId });
}
