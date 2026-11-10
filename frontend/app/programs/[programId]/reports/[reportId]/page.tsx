/**
 * Report page (/programs/[programId]/reports/[reportId]) — one report version.
 */

import ReportViewer from '@/components/reports/report-viewer';

export default async function ReportPage({ params }: { params: Promise<{ programId: string; reportId: string }> }) {
  const { programId, reportId } = await params;
  return <ReportViewer programId={programId} reportId={reportId} />;
}
