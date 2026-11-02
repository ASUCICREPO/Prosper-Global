'use client';

/**
 * Upload page (/upload)
 *
 * Wraps the UploadForm component for audio file uploads.
 */

import UploadForm from '@/components/upload/upload-form';

export default function UploadPage() {
  return (
    <div data-testid="upload-page">
      <h1 className="mb-6 text-2xl font-bold text-neutral-900 dark:text-neutral-100">
        Upload Audio
      </h1>
      <div className="mx-auto max-w-2xl rounded-lg border border-neutral-200 bg-white p-6 shadow-sm dark:border-neutral-700 dark:bg-neutral-800">
        <UploadForm />
      </div>
    </div>
  );
}
