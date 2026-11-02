/**
 * ACoRN Pipeline - Shared TypeScript Types
 */

/** Supported interview languages */
export type SupportedLanguage = 'fr-FR' | 'es-US' | 'sw-KE' | 'ar-AE' | 'my-MM';

/** Language options with display labels */
export const SUPPORTED_LANGUAGES: { label: string; value: SupportedLanguage }[] = [
  { label: 'French', value: 'fr-FR' },
  { label: 'Spanish', value: 'es-US' },
  { label: 'Swahili', value: 'sw-KE' },
  { label: 'Arabic', value: 'ar-AE' },
  { label: 'Burmese', value: 'my-MM' },
];

/** Pipeline stage status */
export interface PipelineStage {
  name: string;
  status: 'pending' | 'in-progress' | 'complete' | 'failed';
  startedAt?: string;
  completedAt?: string;
}

/** Assessment record */
export interface Assessment {
  id: string;
  status: string;
  language: string;
  location: string;
  interviewer: string;
  createdAt: string;
  stages: PipelineStage[];
}

/** Generated report */
export interface Report {
  id: string;
  assessmentId: string;
  location: string;
  generatedAt: string;
  htmlUrl: string;
  summary: string;
}

/** Metadata attached to an uploaded audio file */
export interface UploadMetadata {
  language: SupportedLanguage;
  interviewer: string;
  location: string;
  date: string;
  notes?: string;
}

/** Standardized API error */
export interface ApiError {
  message: string;
  statusCode?: number;
}
