/**
 * Report service — consolidated, versioned program reports.
 */

import { apiClient } from '@/lib/api-client';
import { isProcessed } from '@/lib/constants/pipeline';
import type { ProgramReport, Recording, ReportFilters } from '@/types';

export const EMPTY_FILTERS: ReportFilters = { locations: [], dateFrom: '', dateTo: '' };

function query(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString();
  return qs ? `?${qs}` : '';
}

/** Versions of one program's reports, newest first. */
export async function listProgramReports(programId: string): Promise<ProgramReport[]> {
  const data = await apiClient.get<{ reports?: ProgramReport[] }>(`/programs/${encodeURIComponent(programId)}/reports`);
  return data.reports ?? [];
}

/** Reports across all programs, newest first. */
export async function listAllReports(filters: { programId?: string } = {}): Promise<ProgramReport[]> {
  const data = await apiClient.get<{ reports?: ProgramReport[] }>(`/reports${query(filters)}`);
  return data.reports ?? [];
}

/** Longest "Focus on…" text the backend accepts. */
export const MAX_FOCUS_LENGTH = 500;

/**
 * Start a new report version (attributed to the signed-in user). No filters and no focus
 * = All: every processed recording in the program. Returns at once with status
 * 'generating'; Claude writes it in the background (usually 1–5 minutes).
 * Not retried automatically: a lost reply must not create a second version.
 */
export function generateReport(programId: string, filters: Partial<ReportFilters> = {}, focus = ''): Promise<ProgramReport> {
  return apiClient.post<ProgramReport>(`/programs/${encodeURIComponent(programId)}/reports`, {
    ...EMPTY_FILTERS,
    ...filters,
    focus: focus.trim().slice(0, MAX_FOCUS_LENGTH),
  });
}

/**
 * Rebuild a failed version in place (same version number, recordings, filters and focus).
 * Safe if pressed twice: the server lets only one retry start.
 */
export function retryReport(report: Pick<ProgramReport, 'programId' | 'id'>): Promise<ProgramReport> {
  return apiClient.post<ProgramReport>(
    `/programs/${encodeURIComponent(report.programId)}/reports/${encodeURIComponent(report.id)}/retry`,
    {},
  );
}

/** Tell the backend the upload batch is complete: it waits for this many recordings, then generates one report. */
export function completeUploadBatch(programId: string, batchId: string, recordingCount: number): Promise<unknown> {
  // Idempotent on the server (the first close wins), so retrying is safe
  return apiClient.post(
    `/programs/${encodeURIComponent(programId)}/batches/${encodeURIComponent(batchId)}/complete`,
    { recordingCount },
    { retry: true },
  );
}

export function getReportHtml(programId: string, reportId: string): Promise<string> {
  return apiClient.getText(`/programs/${encodeURIComponent(programId)}/reports/${encodeURIComponent(reportId)}`);
}

/** The same report as editable Markdown. */
export function getReportMarkdown(programId: string, reportId: string): Promise<string> {
  return apiClient.getText(`/programs/${encodeURIComponent(programId)}/reports/${encodeURIComponent(reportId)}?format=md`);
}

/** Recordings a report with these filters would include (mirrors the backend rules: dates are upload dates). */
export function recordingsMatching(recordings: Recording[], filters: ReportFilters): Recording[] {
  const wanted = new Set(filters.locations.map((l) => l.toLowerCase()));
  return recordings.filter((r) => {
    if (!isProcessed(r.status)) return false;
    if (wanted.size && !wanted.has((r.location || '').toLowerCase())) return false;
    const day = r.uploadDate || r.createdAt.slice(0, 10);
    if (filters.dateFrom && (!day || day < filters.dateFrom)) return false;
    if (filters.dateTo && (!day || day > filters.dateTo)) return false;
    return true;
  });
}

/** Human label: "All locations · v3" or "Gulu, Kampala · 01 Jan 2026 – 31 Mar 2026 · v2". */
export function reportLabel(report: Pick<ProgramReport, 'scopeLabel' | 'version'>): string {
  return `${report.scopeLabel || 'All locations'} · v${report.version}`;
}

export function reportFileName(report: Pick<ProgramReport, 'programName' | 'scope' | 'scopeLabel' | 'version'>): string {
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'report';
  const scope = report.scope === 'program' ? 'all-locations' : slug(report.scopeLabel);
  return `${slug(report.programName)}-${scope}-v${report.version}.md`;
}

// ─── Browser file actions ───────────────────────────────────────────────────

function htmlBlobUrl(html: string): string {
  return URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
}

/** Download a report as an editable Markdown (.md) file. */
export async function downloadReport(report: ProgramReport): Promise<void> {
  const markdown = await getReportMarkdown(report.programId, report.id);
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = reportFileName(report);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** Open the report in a new tab, optionally opening the print dialog (Save as PDF). */
export function openReport(html: string, { print = false } = {}): void {
  const url = htmlBlobUrl(html);
  const win = window.open(url, '_blank');
  if (print && win) win.addEventListener('load', () => win.print(), { once: true });
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
