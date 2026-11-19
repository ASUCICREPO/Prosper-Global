'use client';

/**
 * Upload page (/upload?programId=...) — Figma "08 Upload audio".
 */

import { Breadcrumbs, PageHeader } from '@/components/layout/page-header';
import QueryPage from '@/components/layout/query-page';
import UploadForm from '@/components/upload/upload-form';
import { programHref } from '@/lib/routes';

export default function UploadPage() {
  return (
    <QueryPage
      render={(params) => {
        const programId = params.get('programId') ?? '';
        const back = programId ? { label: 'Back to program', href: programHref(programId) } : { label: 'Back to all programs', href: '/programs' };
        return (
          <div data-testid="upload-page">
            <Breadcrumbs back={back} crumbs={[{ label: 'Programs', href: '/programs' }, { label: 'Upload audio' }]} />
            <PageHeader title="Upload audio" />
            <UploadForm initialProgramId={programId} />
          </div>
        );
      }}
    />
  );
}
