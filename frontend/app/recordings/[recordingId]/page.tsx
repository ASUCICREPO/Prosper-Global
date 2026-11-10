/**
 * Recording page (/recordings/[recordingId]) — one uploaded audio file.
 */

import RecordingJourney from '@/components/recordings/recording-journey';

export default async function RecordingPage({ params }: { params: Promise<{ recordingId: string }> }) {
  const { recordingId } = await params;
  return <RecordingJourney recordingId={recordingId} />;
}
