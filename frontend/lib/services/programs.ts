/**
 * Program service — programs group recordings across locations.
 * Programs are created implicitly by uploads tagged with a new program name.
 */

import { apiClient } from '@/lib/api-client';
import type { Program, ProgramDetail } from '@/types';

export async function listPrograms(): Promise<Program[]> {
  const data = await apiClient.get<{ programs?: Program[] }>('/programs');
  return data.programs ?? [];
}

export function getProgram(programId: string): Promise<ProgramDetail> {
  return apiClient.get<ProgramDetail>(`/programs/${encodeURIComponent(programId)}`);
}

/** Mirrors the backend's name → id mapping, to tell whether a typed name is new. */
export function normaliseProgramName(name: string): string {
  return name.trim().toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, '-').replace(/^[-_]+|[-_]+$/g, '');
}
