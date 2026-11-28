/**
 * ACoRN — shared TypeScript types (API shapes).
 *
 * A Program groups many Recordings (audio files), one location each. Reports are
 * consolidated per program (optionally filtered by location / date) and versioned.
 */

import type { SupportedLanguage } from '@/lib/constants/pipeline';

export type { SupportedLanguage };

/** Per-stage pipeline status of a recording */
export interface PipelineStage {
  name: string;
  status: 'pending' | 'in-progress' | 'complete' | 'failed';
}

/** One uploaded audio file. GET /status/{id} and program detail. */
export interface Recording {
  id: string;
  programId: string;
  /** uploaded | transcribing | transcribed | translated | redacted | extracted | reported | failed */
  status: string;
  fileName: string;
  /** Upload batch (files uploaded together) */
  batchId?: string;
  /** Typed at upload for the batch, else detected from the interview; 'Unknown location' if neither */
  location: string;
  /** YYYY-MM-DD shown as the recording's date: interview date, else upload date */
  recordingDate?: string;
  /** YYYY-MM-DD the file was uploaded — what report date filters use */
  uploadDate?: string;
  language: string;
  /** Signed-in Cognito user who uploaded it (name, or email) */
  uploadedBy: string;
  uploadedByEmail?: string;
  notes?: string;
  interviewDate?: string;
  createdAt: string;
  stages: PipelineStage[];
  /** First program report that included this recording */
  reportId?: string;
  reportedAt?: string;
  failedAt?: string;
  failureReason?: string;
  /** How sure speech-to-text was of its words, 0-100 */
  transcriptionConfidence?: number | null;
  transcriptionEngine?: string;
  needCount?: number | null;
  maxSeverity?: string;
}

/** A program, as listed. */
export interface Program {
  id: string;
  name: string;
  description: string;
  locations: string[];
  createdBy?: string;
  createdAt: string;
  updatedAt?: string;
  recordingCount?: number;
  processedCount?: number;
  processingCount?: number;
  failedCount?: number;
  /** Recordings already included in an All (whole-program) report */
  reportedCount?: number;
  lastUploadAt?: string;
  /** YYYY-MM-DD range of the recordings' dates (interview date, else upload date) */
  firstRecordingDate?: string;
  lastRecordingDate?: string;
  /** Language codes chosen at upload */
  languages?: string[];
}

/** One identified need in a recording's analysis. */
export interface RecordingNeed {
  category: string;
  severity: string;
  description: string;
  affectedPopulation: string;
  quote: string;
}

/** GET /recordings/{id}/analysis — per-recording report data (read-only). */
export interface RecordingAnalysis {
  recordingId: string;
  /** false until the recording has been analysed */
  available: boolean;
  summary: string;
  locationMentioned: string;
  needs: RecordingNeed[];
  urgentIssues: string[];
  recommendations: string[];
  keyQuotes: string[];
  demographics: Record<string, number>;
  redaction: { total?: number | null; checks: Record<string, number> };
}

/** GET /programs/{id} */
export interface ProgramDetail extends Program {
  recordings: Recording[];
}

/** Which recordings a report covers. Empty = every processed recording (All). */
export interface ReportFilters {
  locations: string[];
  /** YYYY-MM-DD, compared with the interview date (or the upload date when none was given) */
  dateFrom: string;
  dateTo: string;
}

/** One generated version of a consolidated report. */
export interface ProgramReport {
  id: string;
  programId: string;
  programName: string;
  /** Versions are numbered per scope (same filters → next version) */
  version: number;
  /** 'program' = All (no filters, no focus); 'filtered' = locations, date range and/or focus */
  scope: 'program' | 'filtered';
  scopeKey: string;
  /** e.g. "All locations" or "Gulu, Kampala · 01 Jan 2026 – 31 Mar 2026" */
  scopeLabel: string;
  filters: ReportFilters;
  /** Optional "Focus on…" instruction given when it was generated */
  focus: string;
  /** Written in the background: 'generating' → 'ready' (or 'failed') */
  status: 'generating' | 'ready' | 'failed';
  /** 'written' = Claude's analysis + figures; 'figures' = figures only (analysis unavailable) */
  analysis: 'written' | 'figures' | 'legacy';
  error?: string;
  /** 'auto' (an upload batch finished) or 'manual' */
  trigger: string;
  /** Set on automatic reports: the upload batch that triggered it */
  batch?: { id: string; recordingCount: number; failedFiles: string[]; uploadedBy: string };
  generatedBy: string;
  generatedAt: string;
  recordingCount: number;
  /** Recordings included in this version */
  recordingIds: string[];
  locations: string[];
  totalNeeds: number;
  criticalNeeds: number;
  size: number;
}

/** Metadata sent with each uploaded file (the uploader comes from the Cognito token) */
export interface UploadMetadata {
  /** Optional, applies to the whole batch; blank → detected per recording */
  location?: string;
  language?: SupportedLanguage;
  date?: string;
  notes?: string;
}

/** Redacted transcript of a recording */
export interface RecordingTranscript {
  recordingId: string;
  fileName: string;
  transcript: string;
}
