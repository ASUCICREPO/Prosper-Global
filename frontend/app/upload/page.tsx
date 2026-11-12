/**
 * Upload page (/upload?programId=...) — Figma "08 Upload audio".
 */

import { Breadcrumbs, PageHeader } from '@/components/layout/page-header';
import UploadForm from '@/components/upload/upload-form';

export default async function UploadPage({ searchParams }: { searchParams: Promise<{ programId?: string }> }) {
  const { programId } = await searchParams;
  const back = programId ? { label: 'Back to program', href: `/programs/${programId}` } : { label: 'Back to all programs', href: '/programs' };
  return (
    <div data-testid="upload-page">
      <Breadcrumbs back={back} crumbs={[{ label: 'Programs', href: '/programs' }, { label: 'Upload audio' }]} />
      <PageHeader title="Upload audio" />
      <UploadForm initialProgramId={programId ?? ''} />
    </div>
  );
}
