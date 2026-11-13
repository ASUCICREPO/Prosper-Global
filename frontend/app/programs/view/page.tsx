'use client';

/** /programs/view?id=… — one program. */

import QueryPage from '@/components/layout/query-page';
import ProgramPage from './program-page';

export default function ProgramViewPage() {
  return <QueryPage render={(p) => <ProgramPage key={p.get('id')} programId={p.get('id') ?? ''} />} />;
}
