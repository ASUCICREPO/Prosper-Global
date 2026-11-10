'use client';

/**
 * RedactedTranscript — the de-identified transcript of one recording, for
 * verifying redaction and analysis without generating a per-file report.
 */

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Download, FileText, Loader2, ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { errorMessage } from '@/lib/api-client';
import { getTranscript } from '@/lib/services/recordings';

export default function RedactedTranscript({ recordingId, fileName }: { recordingId: string; fileName: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Deep link: /recordings/<id>#transcript opens it straight away
  useEffect(() => {
    if (window.location.hash === '#transcript') setOpen(true);
  }, []);

  useEffect(() => {
    if (!open || text !== null) return;
    setLoading(true);
    getTranscript(recordingId)
      .then((t) => setText(t.transcript))
      .catch((err) => setError(errorMessage(err, 'Could not load the transcript.')))
      .finally(() => setLoading(false));
  }, [open, text, recordingId]);

  const download = () => {
    if (!text) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName.replace(/\.[^.]+$/, '') || 'recording'}-redacted.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  return (
    <Card id="transcript" className="scroll-mt-24">
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="size-4 text-success" aria-hidden="true" /> Redacted transcript
          </CardTitle>
          <CardDescription>Personal information is replaced with tokens like [PII-PERSON-1].</CardDescription>
        </div>
        {!open ? (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="show-transcript-btn">
            <FileText /> Show transcript
          </Button>
        ) : (
          text && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigator.clipboard.writeText(text).then(() => toast.success('Transcript copied'))}
              >
                <Copy /> Copy
              </Button>
              <Button size="sm" variant="outline" onClick={download}>
                <Download /> Download
              </Button>
            </div>
          )
        )}
      </CardHeader>
      {open && (
        <CardContent>
          {loading && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading transcript…
            </p>
          )}
          {error && (
            <Alert variant="warning">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {text !== null && (
            <pre className="max-h-[480px] overflow-auto rounded-md bg-muted p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap">
              {text}
            </pre>
          )}
        </CardContent>
      )}
    </Card>
  );
}
