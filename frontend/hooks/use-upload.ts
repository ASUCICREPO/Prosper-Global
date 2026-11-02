'use client';

/**
 * useUpload hook
 *
 * Manages audio file upload state and calls the upload API.
 * Returns status, error, uploaded assessment ID, upload function, and reset.
 */

import { useState, useCallback } from 'react';
import { uploadAudio } from '@/lib/api';
import type { UploadMetadata, ApiError } from '@/types';

export type UploadStatus = 'idle' | 'uploading' | 'success' | 'error';

interface UseUploadReturn {
  status: UploadStatus;
  error: string | null;
  uploadedAssessmentId: string | null;
  upload: (file: File, metadata: UploadMetadata) => Promise<void>;
  reset: () => void;
}

export function useUpload(): UseUploadReturn {
  const [status, setStatus] = useState<UploadStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [uploadedAssessmentId, setUploadedAssessmentId] = useState<string | null>(null);

  const upload = useCallback(async (file: File, metadata: UploadMetadata) => {
    setStatus('uploading');
    setError(null);
    setUploadedAssessmentId(null);

    try {
      const result = await uploadAudio(file, metadata);
      setUploadedAssessmentId(result.assessmentId);

      // Persist to sessionStorage so the pipeline page can auto-track this assessment
      try {
        const key = 'acorn_tracked_assessments';
        const existing: string[] = JSON.parse(sessionStorage.getItem(key) ?? '[]');
        if (!existing.includes(result.assessmentId)) {
          existing.push(result.assessmentId);
          sessionStorage.setItem(key, JSON.stringify(existing));
        }
      } catch {
        // sessionStorage unavailable (SSR) — ignore
      }

      setStatus('success');
    } catch (err: unknown) {
      const apiError = err as ApiError;
      setError(apiError.message ?? 'Upload failed. Please try again.');
      setStatus('error');
    }
  }, []);

  const reset = useCallback(() => {
    setStatus('idle');
    setError(null);
    setUploadedAssessmentId(null);
  }, []);

  return { status, error, uploadedAssessmentId, upload, reset };
}
