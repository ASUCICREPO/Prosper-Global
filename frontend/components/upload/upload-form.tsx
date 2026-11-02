'use client';

/**
 * UploadForm
 *
 * Drag-and-drop audio upload form with language selection, metadata fields,
 * validation, loading/success/error states.
 */

import { useState, useRef, useCallback, type FormEvent, type DragEvent } from 'react';
import Link from 'next/link';
import { FiUploadCloud, FiFile, FiX, FiCheck, FiAlertCircle } from 'react-icons/fi';
import { useUpload } from '@/hooks/use-upload';
import { SUPPORTED_LANGUAGES } from '@/types';
import type { SupportedLanguage, UploadMetadata } from '@/types';

export default function UploadForm() {
  const { status, error, uploadedAssessmentId, upload, reset } = useUpload();

  // Form fields
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState<SupportedLanguage | ''>('');
  const [interviewer, setInterviewer] = useState('');
  const [location, setLocation] = useState('');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);

  const validate = useCallback((): boolean => {
    const errors: Record<string, string> = {};
    if (!file) errors.file = 'Please select an audio file.';
    if (!language) errors.language = 'Please select a language.';
    if (!interviewer.trim()) errors.interviewer = 'Interviewer name is required.';
    if (!location.trim()) errors.location = 'Location is required.';
    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  }, [file, language, interviewer, location]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!validate() || !file || !language) return;

    const metadata: UploadMetadata = {
      language: language as SupportedLanguage,
      interviewer: interviewer.trim(),
      location: location.trim(),
      date: date || new Date().toISOString().split('T')[0],
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };

    await upload(file, metadata);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped && dropped.type.startsWith('audio/')) {
      setFile(dropped);
      setValidationErrors((prev) => ({ ...prev, file: '' }));
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0] ?? null;
    setFile(selected);
    if (selected) {
      setValidationErrors((prev) => ({ ...prev, file: '' }));
    }
  };

  const clearFile = () => {
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const resetForm = () => {
    setFile(null);
    setLanguage('');
    setInterviewer('');
    setLocation('');
    setDate('');
    setNotes('');
    setValidationErrors({});
    if (fileInputRef.current) fileInputRef.current.value = '';
    reset();
  };

  // Success state
  if (status === 'success' && uploadedAssessmentId) {
    return (
      <div
        data-testid="upload-success"
        className="rounded-lg border border-green-200 bg-green-50 p-8 text-center dark:border-green-800 dark:bg-green-900/20"
      >
        <FiCheck className="mx-auto mb-4 h-12 w-12 text-success" aria-hidden="true" />
        <h2 className="mb-2 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
          Upload Successful
        </h2>
        <p className="mb-1 text-sm text-neutral-600 dark:text-neutral-400">
          Assessment ID:{' '}
          <code className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs dark:bg-neutral-700">
            {uploadedAssessmentId}
          </code>
        </p>
        <p className="mb-6 text-sm text-neutral-500 dark:text-neutral-400">
          Your audio file is now being processed through the pipeline.
        </p>
        <div className="flex items-center justify-center gap-3">
          <Link
            href={`/pipeline`}
            className="flex h-11 min-h-[44px] items-center rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-dark"
          >
            Track Pipeline
          </Link>
          <button
            type="button"
            onClick={resetForm}
            data-testid="upload-another-btn"
            className="flex h-11 min-h-[44px] items-center rounded-md border border-neutral-300 bg-white px-4 text-sm font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
          >
            Upload Another
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      {/* Error banner */}
      {status === 'error' && error && (
        <div
          data-testid="upload-error"
          className="mb-6 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20"
          role="alert"
        >
          <FiAlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-error" aria-hidden="true" />
          <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
        </div>
      )}

      {/* Drag-and-drop zone */}
      <div className="mb-6">
        <label
          htmlFor="audio-file"
          className="mb-1.5 block text-sm font-medium text-neutral-700 dark:text-neutral-300"
        >
          Audio File <span className="text-error">*</span>
        </label>
        <div
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          aria-label="Drop audio file here or click to browse"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
          }}
          className={`flex min-h-[120px] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 transition-colors ${
            isDragOver
              ? 'border-primary bg-blue-50 dark:bg-blue-900/20'
              : file
                ? 'border-green-300 bg-green-50 dark:border-green-700 dark:bg-green-900/10'
                : 'border-neutral-300 bg-neutral-50 hover:border-primary hover:bg-blue-50/50 dark:border-neutral-600 dark:bg-neutral-800 dark:hover:border-primary'
          }`}
        >
          <input
            ref={fileInputRef}
            id="audio-file"
            type="file"
            accept="audio/*"
            onChange={handleFileChange}
            className="hidden"
            data-testid="upload-file-input"
            aria-label="Select audio file"
          />

          {file ? (
            <div className="flex items-center gap-2">
              <FiFile className="h-5 w-5 text-success" aria-hidden="true" />
              <span className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                {file.name}
              </span>
              <span className="text-xs text-neutral-500">
                ({(file.size / (1024 * 1024)).toFixed(1)} MB)
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  clearFile();
                }}
                className="ml-2 flex h-6 w-6 items-center justify-center rounded-full hover:bg-neutral-200 dark:hover:bg-neutral-600"
                data-testid="upload-clear-file-btn"
                aria-label="Remove selected file"
              >
                <FiX className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
              <FiUploadCloud className="mb-2 h-8 w-8 text-neutral-400" aria-hidden="true" />
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                Drag &amp; drop an audio file, or click to browse
              </p>
              <p className="mt-1 text-xs text-neutral-400">
                Supports MP3, WAV, M4A, OGG, FLAC
              </p>
            </>
          )}
        </div>
        {validationErrors.file && (
          <p className="mt-1 text-xs text-error" role="alert">
            {validationErrors.file}
          </p>
        )}
      </div>

      {/* Language dropdown */}
      <div className="mb-4">
        <label
          htmlFor="language"
          className="mb-1.5 block text-sm font-medium text-neutral-700 dark:text-neutral-300"
        >
          Language <span className="text-error">*</span>
        </label>
        <select
          id="language"
          value={language}
          onChange={(e) => {
            setLanguage(e.target.value as SupportedLanguage | '');
            setValidationErrors((prev) => ({ ...prev, language: '' }));
          }}
          data-testid="upload-language-select"
          aria-label="Select interview language"
          className="h-11 min-h-[44px] w-full rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
        >
          <option value="">Select language…</option>
          {SUPPORTED_LANGUAGES.map((lang) => (
            <option key={lang.value} value={lang.value}>
              {lang.label} ({lang.value})
            </option>
          ))}
        </select>
        {validationErrors.language && (
          <p className="mt-1 text-xs text-error" role="alert">
            {validationErrors.language}
          </p>
        )}
      </div>

      {/* Interviewer */}
      <div className="mb-4">
        <label
          htmlFor="interviewer"
          className="mb-1.5 block text-sm font-medium text-neutral-700 dark:text-neutral-300"
        >
          Interviewer Name <span className="text-error">*</span>
        </label>
        <input
          id="interviewer"
          type="text"
          value={interviewer}
          onChange={(e) => {
            setInterviewer(e.target.value);
            setValidationErrors((prev) => ({ ...prev, interviewer: '' }));
          }}
          placeholder="e.g. Jane Doe"
          data-testid="upload-interviewer-input"
          aria-label="Interviewer name"
          className="h-11 min-h-[44px] w-full rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
        />
        {validationErrors.interviewer && (
          <p className="mt-1 text-xs text-error" role="alert">
            {validationErrors.interviewer}
          </p>
        )}
      </div>

      {/* Location */}
      <div className="mb-4">
        <label
          htmlFor="location"
          className="mb-1.5 block text-sm font-medium text-neutral-700 dark:text-neutral-300"
        >
          Location <span className="text-error">*</span>
        </label>
        <input
          id="location"
          type="text"
          value={location}
          onChange={(e) => {
            setLocation(e.target.value);
            setValidationErrors((prev) => ({ ...prev, location: '' }));
          }}
          placeholder="e.g. Karamoja, Uganda"
          data-testid="upload-location-input"
          aria-label="Interview location"
          className="h-11 min-h-[44px] w-full rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
        />
        {validationErrors.location && (
          <p className="mt-1 text-xs text-error" role="alert">
            {validationErrors.location}
          </p>
        )}
      </div>

      {/* Date */}
      <div className="mb-4">
        <label
          htmlFor="interview-date"
          className="mb-1.5 block text-sm font-medium text-neutral-700 dark:text-neutral-300"
        >
          Interview Date
        </label>
        <input
          id="interview-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          data-testid="upload-date-input"
          aria-label="Interview date"
          className="h-11 min-h-[44px] w-full rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
        />
      </div>

      {/* Notes */}
      <div className="mb-6">
        <label
          htmlFor="notes"
          className="mb-1.5 block text-sm font-medium text-neutral-700 dark:text-neutral-300"
        >
          Notes
        </label>
        <textarea
          id="notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder="Optional notes about the interview..."
          data-testid="upload-notes-input"
          aria-label="Additional notes"
          className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
        />
      </div>

      {/* Submit */}
      <button
        type="submit"
        disabled={status === 'uploading'}
        data-testid="upload-submit-btn"
        className="flex h-11 min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white transition-colors hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-60"
      >
        {status === 'uploading' ? (
          <>
            <FiUploadCloud className="h-4 w-4 animate-pulse" aria-hidden="true" />
            Uploading…
          </>
        ) : (
          <>
            <FiUploadCloud className="h-4 w-4" aria-hidden="true" />
            Upload Audio
          </>
        )}
      </button>
    </form>
  );
}
