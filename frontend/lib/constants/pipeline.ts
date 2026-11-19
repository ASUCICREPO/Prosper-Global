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
  Transcribe: { title: 'Transcribe', short: 'Transcribing', running: 'Converting speech to text…', done: 'Speech converted to text' },
  Translate: { title: 'Translate', short: 'Translating', running: 'Translating to English…', done: 'Translated to English' },
  Redact: { title: 'Anonymize', short: 'Anonymizing', running: 'Removing personal information…', done: 'Personal information removed' },
  Extract: { title: 'Analyze', short: 'Analysing', running: 'Identifying needs and urgent issues…', done: 'Needs identified' },
  Report: { title: 'Summary report', short: 'Waiting for upload', running: 'Waiting for the rest of the upload…', done: 'In the summary report' },
};

/**
 * The five steps shown on the program page (Figma "Pipeline" step cards) and the
 * four per-file dots, mapped onto the backend stages.
 */
export const DESIGN_STEPS = [
  { stage: 'Transcribe', title: 'Transcribe', tool: 'Amazon Transcribe · Whisper fallback' },
  { stage: 'Translate', title: 'Translate', tool: 'Translated to English' },
  { stage: 'Redact', title: 'Anonymize', tool: 'Comprehend · rules · Claude checks' },
  { stage: 'Extract', title: 'Analyze', tool: 'Notes for the summary report' },
  { stage: 'Report', title: 'Summary report', tool: 'Across files · one version per upload' },
] as const satisfies readonly { stage: PipelineStageName; title: string; tool: string }[];

/** Per-file steps (Figma "Pipeline dots"): Transcribe · Translate · Anonymize · Report. */
export const FILE_STEPS = DESIGN_STEPS.slice(0, 4);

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
