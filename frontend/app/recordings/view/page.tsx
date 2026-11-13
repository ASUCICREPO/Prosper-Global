'use client';

/** /recordings/view?id=… — one uploaded audio file (anonymized transcript). */

import QueryPage from '@/components/layout/query-page';
import RecordingJourney from '@/components/recordings/recording-journey';

export default function RecordingViewPage() {
  return <QueryPage render={(p) => <RecordingJourney key={p.get('id')} recordingId={p.get('id') ?? ''} />} />;
}
