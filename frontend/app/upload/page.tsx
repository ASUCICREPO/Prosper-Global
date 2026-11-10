/**
 * Upload page (/upload?programId=...) — add recordings to a program.
 */

import Link from 'next/link';
import { FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/layout/page-header';
import ProcessSteps from '@/components/process/process-steps';
import UploadForm from '@/components/upload/upload-form';

export default async function UploadPage({ searchParams }: { searchParams: Promise<{ programId?: string }> }) {
  const { programId } = await searchParams;
  return (
    <div data-testid="upload-page">
      <PageHeader
        title="Upload recordings"
        description="Add interview recordings to a program. Each one is processed and included in the program's consolidated report."
        actions={
          <Button variant="outline" asChild>
            <Link href={programId ? `/programs/${programId}` : '/programs'}>
              <FolderOpen /> {programId ? 'Back to program' : 'Programs'}
            </Link>
          </Button>
        }
      />
      <div className="mx-auto max-w-2xl">
        <ProcessSteps upload="current" processing="upcoming" report="upcoming" />
        <Card>
          <CardContent className="p-6">
            <UploadForm initialProgramId={programId ?? ''} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
