/**
 * Pipeline constants shared by the upload form, progress page and uploads list.
 */

export type SupportedLanguage = 'fr-FR' | 'es-US' | 'sw-KE' | 'ar-AE' | 'my-MM';

export const SUPPORTED_LANGUAGES: { label: string; value: SupportedLanguage }[] = [
  { label: 'French', value: 'fr-FR' },
  { label: 'Spanish', value: 'es-US' },
  { label: 'Swahili', value: 'sw-KE' },
  { label: 'Arabic', value: 'ar-AE' },
  { label: 'Burmese', value: 'my-MM' },
];

export function languageLabel(code?: string): string {
  if (!code) return '';
  return SUPPORTED_LANGUAGES.find((l) => l.value === code)?.label ?? code;
}

/** Backend stage names for a recording, in pipeline order. */
export const PIPELINE_STAGES = ['Upload', 'Transcribe', 'Translate', 'Redact', 'Extract', 'Report'] as const;
export type PipelineStageName = (typeof PIPELINE_STAGES)[number];

/** Plain-language copy for each stage. */
export const STAGE_COPY: Record<PipelineStageName, { title: string; short: string; running: string; done: string }> = {
  Upload: { title: 'Audio received', short: 'Receiving audio', running: 'Receiving audio…', done: 'Audio uploaded securely' },
  Transcribe: { title: 'Transcription', short: 'Transcribing', running: 'Converting speech to text…', done: 'Speech converted to text' },
  Translate: { title: 'Translation', short: 'Translating', running: 'Translating to English…', done: 'Translated to English' },
  Redact: { title: 'Privacy protection', short: 'Removing personal info', running: 'Removing personal information…', done: 'Personal information removed' },
  Extract: { title: 'Needs analysis', short: 'Analysing needs', running: 'Identifying needs and urgent issues…', done: 'Needs and urgent issues identified' },
  Report: { title: 'Program report', short: 'Updating report', running: 'Adding to the program report…', done: 'Included in the program report' },
};

export function stageCopy(name?: string) {
  return name && name in STAGE_COPY ? STAGE_COPY[name as PipelineStageName] : undefined;
}

/** Recording statuses after which nothing changes any more. */
export const TERMINAL_STATUSES = ['reported', 'complete', 'failed'] as const;

export function isTerminal(status?: string): boolean {
  return !!status && (TERMINAL_STATUSES as readonly string[]).includes(status);
}

export function isDone(status?: string): boolean {
  return status === 'reported' || status === 'complete';
}

/** Analysis finished — the recording's data can be used in reports. */
export function isProcessed(status?: string): boolean {
  return status === 'extracted' || status === 'aggregated' || isDone(status);
}

/** How often to poll status: a single upload's page polls faster than the list. */
export const POLL_INTERVAL_MS = { detail: 5_000, list: 10_000 } as const;
