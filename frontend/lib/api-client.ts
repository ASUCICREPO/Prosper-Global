/**
 * API client — the single place that talks HTTP to the ACoRN API.
 *
 * - Sends the signed-in user's Cognito ID token (API Gateway Cognito authorizer)
 * - 30s timeout per attempt
 * - Retries network errors and 5xx with exponential backoff (never 4xx)
 * - Throws ApiError (an Error with `status`) carrying a user-friendly message
 */

import { fetchAuthSession } from 'aws-amplify/auth';
import { getApiEndpoint } from '@/lib/config';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;

export class ApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Message safe to show the user for any thrown value. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function statusMessage(status: number): string {
  if (status === 401 || status === 403) return 'Your session has expired. Please sign in again.';
  if (status === 404) return 'Not found.';
  if (status >= 500) return 'Server error. Please try again in a moment.';
  return 'Request error. Please check your input and try again.';
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string; error?: string };
    return body.message || body.error || statusMessage(response.status);
  } catch {
    return statusMessage(response.status);
  }
}

/** fetch() with timeout + retry. Returns only successful responses. */
export async function fetchWithRetry(url: string, init: RequestInit = {}): Promise<Response> {
  let lastError = new ApiError('Unknown error');

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      if (response.ok) return response;

      const message = await readErrorMessage(response);
      // Client errors are final — retrying won't help
      if (response.status < 500) throw new ApiError(message, response.status);
      lastError = new ApiError(message, response.status);
    } catch (error) {
      if (error instanceof ApiError && (error.status ?? 500) < 500) throw error;
      if (error instanceof DOMException && error.name === 'AbortError') {
        lastError = new ApiError('Request timed out. Please try again.');
      } else if (error instanceof TypeError) {
        lastError = new ApiError('Network error. Please check your connection.');
      } else if (error instanceof ApiError) {
        lastError = error;
      }
    } finally {
      clearTimeout(timeoutId);
    }

    if (attempt < MAX_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, 2 ** attempt * 1000));
    }
  }
  throw lastError;
}

/** Authorization header with the current Cognito ID token (refreshed by Amplify when needed). */
async function authHeaders(): Promise<Record<string, string>> {
  const token = (await fetchAuthSession()).tokens?.idToken?.toString();
  // Fail fast instead of sending a request the authorizer will reject
  if (!token) throw new ApiError('Your session has expired. Please sign in again.', 401);
  return { Authorization: token };
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers = await authHeaders();
  const response = await fetchWithRetry(getApiEndpoint(path), {
    method,
    headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await response.json()) as T;
}

export const apiClient = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
  /** GET a non-JSON body (e.g. report HTML). */
  getText: async (path: string) => (await fetchWithRetry(getApiEndpoint(path), { headers: await authHeaders() })).text(),
};
