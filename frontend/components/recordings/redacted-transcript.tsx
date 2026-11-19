'use client';

/**
 * RedactedTranscript — the recording page's main content (Figma "07 File transcript"):
 * identifiers removed per check, then the anonymized transcript with redaction tokens
 * shown as chips, with Copy and Download.
 */

import { Fragment, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Download, Loader2, Lock } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api-client';
import { getTranscript } from '@/lib/services/recordings';
import type { RecordingAnalysis } from '@/types';

/** The redactor's four checks, in the order they run. */
const CHECKS = [
  { key: 'comprehendPii', title: 'Comprehend PII', detail: 'Names, phone numbers, addresses' },
  { key: 'comprehendEntities', title: 'Comprehend entities', detail: 'Names and places changed by translation' },
  { key: 'regex', title: 'Pattern rules', detail: 'Backup check for phone numbers and emails' },
  { key: 'claude', title: 'Claude context check', detail: 'Descriptions that could identify someone' },
] as const;

// Redaction tokens look like [PII-PERSON-1]; split keeps them, IS_TOKEN (non-global, so stateless) detects them
const TOKEN = /(\[[A-Z][A-Z0-9_-]*-\d+\])/;
const IS_TOKEN = /^\[[A-Z][A-Z0-9_-]*-\d+\]$/;

function TranscriptText({ text }: { text: string }) {
  const paragraphs = text.split(/\n{1,}/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className="divide-y divide-divider border-t border-divider">
      {paragraphs.map((p, i) => (
        <p key={i} className="py-4 text-[15px] leading-[1.75]">
          {p.split(TOKEN).map((part, j) =>
            IS_TOKEN.test(part) ? (
              <span key={j} className="mx-0.5 rounded-[4px] bg-foreground px-1.5 py-0.5 align-[1px] font-mono text-[11px] font-medium text-card">
                {part.slice(1, -1).replace(/^PII-/, '')}
              </span>
            ) : (
              <Fragment key={j}>{part}</Fragment>
            ),
          )}
        </p>
      ))}
    </div>
  );
}

function downloadText(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileName.replace(/\.[^.]+$/, '') || 'recording'}-transcript-anonymized.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export default function RedactedTranscript({
  recordingId,
  fileName,
  analysis,
}: {
  recordingId: string;
  fileName: string;
  analysis?: RecordingAnalysis | null;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTranscript(recordingId)
      .then((t) => !cancelled && setText(t.transcript))
      .catch((err) => !cancelled && setError(errorMessage(err, 'Could not load the transcript.')));
    return () => {
      cancelled = true;
    };
  }, [recordingId]);

  const checks = analysis?.redaction.checks ?? {};
  const hasCounts = Object.keys(checks).length > 0;
  const total = analysis?.redaction.total;

  return (
    <div data-testid="redacted-transcript">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">{typeof total === 'number' ? `${total} identifier${total === 1 ? '' : 's'} removed` : 'Identifiers removed'}</p>
        <p className="text-xs text-muted-foreground">Four checks run in order</p>
      </div>

      {hasCounts ? (
        <ol className="mb-3 grid gap-2 sm:grid-cols-2">
          {CHECKS.map((c, i) => (
            <li key={c.key} className="flex items-center gap-3 rounded-md border border-divider bg-subtle px-3.5 py-2.5">
              <span className="w-6 text-center font-mono text-base">{checks[c.key] ?? 0}</span>
              <span>
                <span className="block text-[13px] font-medium">
                  {i + 1}. {c.title}
                </span>
                <span className="block text-xs text-muted-foreground">{c.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mb-3 rounded-md bg-subtle px-3.5 py-2.5 text-xs text-muted-foreground">
          Per-check counts are recorded for recordings processed from now on. Tokens below show what was removed.
        </p>
      )}
      <p className="mb-4 text-xs text-muted-foreground">Counts and figures, such as “40 families”, are kept so they can be analysed.</p>

      {error && (
        <Alert variant="warning">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {text === null && !error && (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading transcript…
        </p>
      )}
      {text !== null && (
        <>
          <TranscriptText text={text} />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-4">
            <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Lock className="size-3.5" aria-hidden="true" /> The original audio and untranslated transcript are restricted to data protection reviewers.
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(text).then(() => toast.success('Transcript copied'))}>
                <Copy /> Copy
              </Button>
              <Button size="sm" variant="outline" onClick={() => downloadText(text, fileName)} data-testid="download-transcript-btn">
                <Download /> Download
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
