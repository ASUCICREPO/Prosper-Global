/**
 * ACoRN Frontend - API Client
 *
 * All API calls go through apiRequest(), which:
 * - Builds the full URL from config.apiUrl
 * - Attaches a Cognito JWT via fetchAuthSession()
 * - Enforces a 30-second timeout with AbortController
 * - Maps errors to user-friendly messages
 */

import { fetchAuthSession } from 'aws-amplify/auth';
import config from '@/lib/config';
import type { Assessment, Report, UploadMetadata, ApiError } from '@/types';

/** Default request timeout in milliseconds */
const REQUEST_TIMEOUT_MS = 30_000;

/**
 * Map raw errors to user-friendly messages.
 */
function toUserMessage(error: unknown, statusCode?: number): string {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'Request timed out. Please try again.';
  }
  if (error instanceof TypeError) {
    // Network failures (DNS, CORS, offline) surface as TypeError in fetch
    return 'Network connection failed. Please check your connection.';
  }
  if (statusCode && statusCode >= 500) {
    return 'Server error. Please try again later.';
  }
  if (statusCode && statusCode >= 400) {
    return 'Request error. Please check your input and try again.';
  }
  return 'An unexpected error occurred. Please try again.';
}

/**
 * Core request helper shared by all API functions.
 */
async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    // Retrieve the current session's JWT token
    const session = await fetchAuthSession();
    const token = session.tokens?.idToken?.toString() ?? '';

    const url = `${config.apiUrl}${path}`;

    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });

    if (!response.ok) {
      let serverMessage = '';
      try {
        const errorBody = (await response.json()) as { message?: string };
        serverMessage = errorBody.message ?? '';
      } catch {
        // response body wasn't JSON — ignore
      }

      const apiError: ApiError = {
        message: serverMessage || toUserMessage(null, response.status),
        statusCode: response.status,
      };
      throw apiError;
    }

    return (await response.json()) as T;
  } catch (error) {
    // Re-throw ApiError as-is; wrap everything else
    if (
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error
    ) {
      throw error;
    }

    const apiError: ApiError = {
      message: toUserMessage(error),
    };
    throw apiError;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ─── Public API Functions ───────────────────────────────────────────────────

/**
 * Upload an audio file with metadata.
 * Uses multipart/form-data so the file streams to the backend.
 */
export async function uploadAudio(
  file: File,
  metadata: UploadMetadata,
): Promise<{ assessmentId: string }> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('metadata', JSON.stringify(metadata));

  // Let the browser set the Content-Type (with boundary) for FormData
  const session = await fetchAuthSession();
  const token = session.tokens?.idToken?.toString() ?? '';

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const url = `${config.apiUrl}/upload`;
    const response = await fetch(url, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    if (!response.ok) {
      let serverMessage = '';
      try {
        const errorBody = (await response.json()) as { message?: string };
        serverMessage = errorBody.message ?? '';
      } catch {
        // ignore
      }
      const apiError: ApiError = {
        message: serverMessage || toUserMessage(null, response.status),
        statusCode: response.status,
      };
      throw apiError;
    }

    return (await response.json()) as { assessmentId: string };
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'statusCode' in error) {
      throw error;
    }
    const apiError: ApiError = { message: toUserMessage(error) };
    throw apiError;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Get the current status of an assessment (including pipeline stages).
 */
export async function getStatus(assessmentId: string): Promise<Assessment> {
  return apiRequest<Assessment>(`/status/${encodeURIComponent(assessmentId)}`, {
    method: 'GET',
  });
}

/**
 * List all available reports.
 */
export async function getReports(): Promise<Report[]> {
  return apiRequest<Report[]>('/reports', { method: 'GET' });
}

/**
 * Get a single report by ID.
 */
export async function getReport(reportId: string): Promise<Report> {
  return apiRequest<Report>(`/reports/${encodeURIComponent(reportId)}`, {
    method: 'GET',
  });
}

/**
 * Start the processing pipeline for an assessment.
 */
export async function startPipeline(
  assessmentId: string,
): Promise<{ executionArn: string }> {
  return apiRequest<{ executionArn: string }>('/pipeline/start', {
    method: 'POST',
    body: JSON.stringify({ assessmentId }),
  });
}
