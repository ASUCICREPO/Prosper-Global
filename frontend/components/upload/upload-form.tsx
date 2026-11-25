'use client';

/**
 * UploadForm — Figma "08 Upload audio": steps, drop zone, details that apply to all
 * files, the files table and the upload action row.
 *
 * The program works like a tag: pick an existing name or type a new one (the first
 * upload creates it). The optional location applies to the whole upload batch; when
 * blank, the location of each recording is detected from the interview.
 * All files in one submit share a batch id → one report version for the batch.
 * Interview date: optional, per file in the table. Upload date: today, recorded
 * automatically (shown read-only) — it is what report date filters use.
 * The uploader is the signed-in Cognito user (recorded server-side from the token).
 * Decision: no redirect when an upload finishes | the user may be doing something else by
 * then; the notification has an Open button instead, and finished rows link to their page.
 */

import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, ChevronRight, Loader2, TriangleAlert, Upload, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { useAuth } from '@/contexts/auth-context';
import { usePrograms } from '@/hooks/use-programs';
import { errorMessage } from '@/lib/api-client';
import { SUPPORTED_LANGUAGES, languageLabel, type SupportedLanguage } from '@/lib/constants/pipeline';
import { normaliseProgramName } from '@/lib/services/programs';
import { completeUploadBatch } from '@/lib/services/reports';
import { newBatchId, startPipelineSafely, uploadRecording } from '@/lib/services/uploads';
import { cn, formatBytes, localDay } from '@/lib/utils';
import { programHref, recordingHref } from '@/lib/routes';

type FileStatus = 'ready' | 'uploading' | 'done' | 'not-started' | 'failed' | 'invalid';
interface QueuedFile {
  key: string;
  file: File;
  status: FileStatus;
  error?: string;
  /** Set once the file is stored, so its row can link to its page */
  recordingId?: string;
  /** Optional interview date for this file */
  date: string;
}

const isAudio = (f: File) => f.type.startsWith('audio/');

const STATUS_PILL: Record<FileStatus, { label: string; variant: 'muted' | 'default' | 'success' | 'warning' | 'destructive' }> = {
  ready: { label: 'Ready', variant: 'muted' },
  uploading: { label: 'Uploading…', variant: 'default' },
  done: { label: 'Processing', variant: 'success' },
  'not-started': { label: 'Uploaded · not started', variant: 'warning' },
  failed: { label: 'Failed', variant: 'destructive' },
  invalid: { label: "Can't upload", variant: 'destructive' },
};

/** Figma "Upload steps": Choose files · Check details · Upload. */
function UploadSteps({ step }: { step: 1 | 2 | 3 }) {
  const steps = ['Choose files', 'Check details', 'Upload'];
  return (
    <ol className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2" aria-label="Upload steps">
      {steps.map((label, i) => {
        const n = i + 1;
        const state = n < step ? 'done' : n === step ? 'current' : 'upcoming';
        return (
          <li key={label} className="flex items-center gap-2 text-sm" aria-current={state === 'current' ? 'step' : undefined}>
            <span
              className={cn(
                'flex size-6 items-center justify-center rounded-full text-xs font-semibold',
                state === 'done' && 'bg-primary text-primary-foreground',
                state === 'current' && 'border-2 border-primary text-primary',
                state === 'upcoming' && 'text-muted-foreground',
              )}
            >
              {state === 'done' ? <Check className="size-3.5" aria-hidden="true" /> : n}
            </span>
            <span className={cn(state === 'upcoming' ? 'text-muted-foreground' : 'font-semibold')}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export default function UploadForm({ initialProgramId = '' }: { initialProgramId?: string }) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { data: programs } = usePrograms();
  const { user } = useAuth();

  const [programName, setProgramName] = useState('');
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [location, setLocation] = useState('');
  const [language, setLanguage] = useState<SupportedLanguage | ''>('');
  const today = useMemo(() => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }), []);
  const [notes, setNotes] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [programError, setProgramError] = useState<string | null>(null);
  /** Program of the last finished upload — shown as a link next to the upload button */
  const [finishedProgramId, setFinishedProgramId] = useState('');

  // Coming from a program page (?programId=…): prefill that program's name once loaded
  useEffect(() => {
    if (!initialProgramId || !programs) return;
    const initial = programs.find((p) => p.id === initialProgramId);
    if (initial) setProgramName((current) => current || initial.name);
  }, [initialProgramId, programs]);

  // Existing program matching the typed name (same normalisation as the backend)
  const program = useMemo(() => {
    const key = normaliseProgramName(programName);
    return key ? programs?.find((p) => normaliseProgramName(p.name) === key) : undefined;
  }, [programs, programName]);
  const programOptions = useMemo<ComboboxOption[]>(
    () => (programs ?? []).map((p) => ({ value: p.name, meta: `${p.recordingCount ?? 0} recording${p.recordingCount === 1 ? '' : 's'}` })),
    [programs],
  );
  const locationOptions = useMemo<ComboboxOption[]>(() => (program?.locations ?? []).map((loc) => ({ value: loc })), [program]);
  const isNewProgram = !!programName.trim() && !!programs && !program;

  const ready = queue.filter((q) => q.status === 'ready');
  const invalid = queue.filter((q) => q.status === 'invalid');
  const maxInterviewDay = localDay();
  const hasFutureDate = ready.some((q) => q.date > maxInterviewDay);
  const readyBytes = ready.reduce((sum, q) => sum + q.file.size, 0);
  const step: 1 | 2 | 3 = uploading ? 3 : queue.length ? 2 : 1;

  const addFiles = (incoming: FileList | File[]) => {
    const added = Array.from(incoming).map<QueuedFile>((file) => ({
      key: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      status: isAudio(file) ? 'ready' : 'invalid',
      date: '',
      error: isAudio(file)
        ? undefined
        : `Not an audio file we accept (${file.name.split('.').pop() || file.type || 'unknown'}). Use MP3, WAV, M4A, AAC, OGG or FLAC.`,
    }));
    setQueue((prev) => [...prev, ...added]);
  };

  const removeFile = (key: string) => setQueue((prev) => prev.filter((q) => q.key !== key));
  const setFileDate = (key: string, value: string) => setQueue((prev) => prev.map((q) => (q.key === key ? { ...q, date: value } : q)));
  const setStatus = (key: string, status: FileStatus, error?: string, recordingId?: string) =>
    setQueue((prev) => prev.map((q) => (q.key === key ? { ...q, status, error, recordingId: recordingId ?? q.recordingId } : q)));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!normaliseProgramName(programName)) {
      setProgramError('Enter a program name.');
      document.getElementById('program')?.focus();
      return;
    }
    if (ready.length === 0 || hasFutureDate) return;

    setUploading(true);
    setProgress(0);
    // Location is optional and applies to the whole batch; blank → detected per interview.
    const metadata = {
      ...(location.trim() ? { location: location.trim() } : {}),
      language: language || undefined,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };

    // Use the existing program's exact name when the typed one matches it
    const name = program?.name ?? programName.trim();
    // Decision: one batch id per submit | the backend makes ONE report version once
    //   every recording in the batch has finished, instead of one per file.
    const batchId = newBatchId();
    const ids: string[] = [];
    let uploadedProgramId = program?.id ?? '';
    const failures: string[] = [];
    const notStarted: string[] = [];
    const toSend = ready;
    for (const [i, q] of toSend.entries()) {
      setStatus(q.key, 'uploading');
      let recordingId = '';
      try {
        const uploaded = await uploadRecording(q.file, name, { ...metadata, ...(q.date ? { date: q.date } : {}) }, batchId);
        recordingId = uploaded.recordingId;
        uploadedProgramId = uploaded.programId;
      } catch (err) {
        const message = errorMessage(err, 'Upload failed');
        failures.push(`${q.file.name}: ${message}`);
        setStatus(q.key, 'failed', message);
        setProgress(((i + 1) / toSend.length) * 100);
        continue;
      }
      // The file is stored. A lost reply here must not be reported as a failed upload:
      // startPipelineSafely checks whether processing started anyway.
      if (await startPipelineSafely(recordingId)) {
        ids.push(recordingId); // only recordings that are actually processing count toward the batch
        setStatus(q.key, 'done', undefined, recordingId);
      } else {
        notStarted.push(recordingId);
        setStatus(q.key, 'not-started', 'Uploaded, but processing didn’t start. Open the file to start it.', recordingId);
      }
      setProgress(((i + 1) / toSend.length) * 100);
    }

    if (ids.length > 0) {
      try {
        await completeUploadBatch(uploadedProgramId, batchId, ids.length);
      } catch (err) {
        toast.warning('Uploaded, but the automatic report could not be scheduled', {
          description: `${errorMessage(err)} — you can generate the report from the program page.`,
        });
      }
    }
    setUploading(false);

    if (notStarted.length) {
      toast.warning(`${notStarted.length} file${notStarted.length === 1 ? '' : 's'} uploaded but not started`, {
        description: 'They are saved. Open each one from the list and choose “Start processing”.',
      });
    }
    if (ids.length === 0) {
      if (!notStarted.length) toast.error('Upload failed', { description: failures[0] });
      return;
    }
    if (failures.length) toast.warning(`${failures.length} file(s) failed`, { description: failures.join('\n') });
    setFinishedProgramId(uploadedProgramId);
    const target = ids.length === 1 && toSend.length === 1 ? recordingHref(ids[0]) : programHref(uploadedProgramId);
    toast.success(ids.length === 1 ? 'Upload complete — processing started' : `${ids.length} files uploaded — processing started`, {
      description: 'One summary report version is created when all of them have finished.',
      action: { label: 'Open', onClick: () => router.push(target) },
      duration: 15_000,
    });
  };

  return (
    <form onSubmit={handleSubmit} noValidate data-testid="upload-form">
      <p className="-mt-4 mb-6 text-sm text-muted-foreground">
        {program ? (
          <>
            Adding to <span className="font-semibold text-foreground">{program.name}</span>
            {program.locations.length > 0 && ` · ${program.locations.slice(0, 3).join(', ')}${program.locations.length > 3 ? '…' : ''}`}
          </>
        ) : isNewProgram ? (
          <>
            Creating <span className="font-semibold text-foreground">{programName.trim()}</span> with this upload
          </>
        ) : (
          'Choose a program, then add the audio files.'
        )}
      </p>

      <UploadSteps step={step} />

      {/* Drop zone */}
      <div
        onDragOver={(e: DragEvent) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setIsDragOver(false);
          if (!uploading) addFiles(e.dataTransfer.files);
        }}
        className={cn(
          'mb-7 flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors',
          isDragOver ? 'border-primary bg-brand-soft/60' : 'border-input bg-card',
        )}
        data-testid="upload-drop-zone"
      >
        <input
          ref={fileInputRef}
          id="audio-file"
          type="file"
          accept="audio/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = '';
          }}
          data-testid="upload-file-input"
        />
        <span className="mb-4 flex size-11 items-center justify-center rounded-full bg-brand-soft text-primary">
          <Upload className="size-5" aria-hidden="true" />
        </span>
        <p className="text-base font-semibold">Drag audio files here</p>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          MP3, WAV, M4A, AAC, OGG or FLAC · one conversation per file · long recordings supported
        </p>
        <Button type="button" className="mt-5" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
          Browse files
        </Button>
      </div>

      {/* Details for all files */}
      <section aria-label="Details for all files" className="mb-7 rounded-lg border bg-card p-5">
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <Label htmlFor="program">
              Program <span className="text-destructive">*</span>
            </Label>
            <Combobox
              id="program"
              value={programName}
              onValueChange={(v) => {
                setProgramName(v);
                setProgramError(null);
              }}
              options={programOptions}
              createLabel="New program"
              placeholder={programs?.length ? 'Choose a program or type a new name' : 'e.g. Eastern Region 2026'}
              aria-invalid={!!programError}
              data-testid="upload-program-input"
            />
            <p className={cn('mt-1 text-xs', programError ? 'text-destructive' : 'text-muted-foreground')}>
              {programError ??
                (isNewProgram
                  ? 'New program — it will be created with this upload.'
                  : 'Recordings with the same program name are reported together.')}
            </p>
          </div>
          <div>
            <Label htmlFor="location">
              Location (for all files) <span className="font-normal text-muted-foreground">· optional</span>
            </Label>
            <Combobox
              id="location"
              value={location}
              onValueChange={setLocation}
              options={locationOptions}
              createLabel={locationOptions.length ? 'New location' : undefined}
              placeholder="Detect from each interview"
              data-testid="upload-location-input"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {location.trim()
                ? 'Applies to every file in this upload.'
                : 'Leave blank to detect the location from what is said in each recording.'}
            </p>
          </div>
          <div>
            <Label htmlFor="language">Language spoken</Label>
            <Select
              id="language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as SupportedLanguage | '')}
              data-testid="upload-language-select"
            >
              <option value="">Detect automatically</option>
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="upload-date">Upload date</Label>
            <Input id="upload-date" value={today} readOnly disabled data-testid="upload-date-input" />
            <p className="mt-1 text-xs text-muted-foreground">
              Recorded automatically. Set each recording&apos;s interview date in the table below.
            </p>
          </div>
          <div className="md:col-span-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes about the interviews…"
            />
          </div>
        </div>
      </section>

      {/* Files */}
      {queue.length > 0 && (
        <section aria-label="Files" className="mb-7 overflow-hidden rounded-lg border bg-card" data-testid="upload-files">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5">
            <h2 className="text-base font-semibold">Files ({queue.length})</h2>
            <p className="text-[13px] text-muted-foreground">
              {ready.length} ready · {formatBytes(readyBytes)}
              {invalid.length > 0 && ` · ${invalid.length} can’t be uploaded`}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
                  <th className="py-3 pr-3 pl-5">File</th>
                  <th className="px-3 py-3">Interview date</th>
                  <th className="px-3 py-3">Size</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="py-3 pr-5 pl-3">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {queue.map((q) => {
                  const pill = STATUS_PILL[q.status];
                  return (
                    <tr key={q.key} className="border-b border-muted align-top last:border-b-0">
                      <td className="max-w-md py-3.5 pr-3 pl-5">
                        <p className="truncate font-mono text-[13px]" title={q.file.name}>
                          {q.file.name}
                        </p>
                        {q.status === 'done' && q.recordingId && (
                          <Link href={recordingHref(q.recordingId)} className="mt-1 inline-block text-xs font-medium text-primary underline">
                            Open
                          </Link>
                        )}
                        {q.error && (
                          <p className={cn('mt-1 flex gap-1.5 text-xs', q.status === 'not-started' ? 'text-warning' : 'text-destructive')}>
                            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" /> {q.error}
                            {q.status === 'not-started' && q.recordingId && (
                              <Link href={recordingHref(q.recordingId)} className="font-medium underline">
                                Open
                              </Link>
                            )}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {q.status === 'invalid' ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <>
                            <Input
                              type="date"
                              value={q.date}
                              max={maxInterviewDay}
                              onChange={(e) => setFileDate(q.key, e.target.value)}
                              disabled={q.status !== 'ready' || uploading}
                              className="h-9 w-40"
                              aria-label={`Interview date for ${q.file.name}`}
                              aria-invalid={q.date > maxInterviewDay}
                            />
                            {q.date > maxInterviewDay && <p className="mt-1 text-xs text-destructive">Can’t be in the future.</p>}
                          </>
                        )}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap text-muted-foreground">{formatBytes(q.file.size)}</td>
                      <td className="px-3 py-3.5">
                        <Badge variant={pill.variant}>
                          {q.status === 'uploading' && <Loader2 className="animate-spin" />}
                          {pill.label}
                        </Badge>
                      </td>
                      <td className="py-3 pr-5 pl-3 text-right">
                        {(q.status === 'ready' || q.status === 'invalid') && (
                          <button
                            type="button"
                            onClick={() => removeFile(q.key)}
                            disabled={uploading}
                            className="rounded-sm p-1 text-muted-foreground hover:bg-subtle hover:text-foreground"
                            aria-label={`Remove ${q.file.name}`}
                          >
                            <X className="size-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Upload */}
      <section aria-label="Upload" className="rounded-lg border bg-card p-5">
        {uploading && (
          <div className="mb-4">
            <div className="mb-1.5 flex justify-between text-xs text-muted-foreground">
              <span>Uploading {ready.length + queue.filter((q) => q.status === 'uploading').length} file(s)…</span>
              <span>{Math.round(progress)}%</span>
            </div>
            <Progress value={progress} label="Upload progress" />
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="max-w-xl text-[13px] text-muted-foreground">
            {invalid.length > 0 && `${invalid.length} file${invalid.length === 1 ? '' : 's'} that can’t be uploaded will be skipped. `}
            Files start processing as soon as each one finishes uploading. One summary report version is created when all of them have
            finished.
          </p>
          <div className="flex gap-2.5">
            <Button type="button" variant="outline" asChild>
              {finishedProgramId && !uploading ? (
                <Link href={programHref(finishedProgramId)}>Go to program</Link>
              ) : (
                <Link href={initialProgramId ? programHref(initialProgramId) : '/programs'}>Cancel</Link>
              )}
            </Button>
            <Button type="submit" disabled={uploading || ready.length === 0 || hasFutureDate} data-testid="upload-submit-btn">
              {uploading && <Loader2 className="animate-spin" />}
              {uploading ? 'Uploading…' : ready.length ? `Upload ${ready.length} file${ready.length === 1 ? '' : 's'}` : 'Upload files'}
            </Button>
          </div>
        </div>
        <details className="group mt-4 text-[13px]">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-foreground">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" /> What gets sent with each file
          </summary>
          <ul className="mt-2 ml-5 list-disc space-y-1 text-muted-foreground">
            <li>File name: the original name with the upload date and time in front</li>
            <li>Program: {program?.name ?? (programName.trim() || '—')}</li>
            <li>Location: {location.trim() || 'detected from the interview'}</li>
            <li>Language: {language ? languageLabel(language) : 'detected automatically'}</li>
            <li>
              Interview date: {queue.some((q) => q.date) ? 'per file, as set in the table' : 'not set'} · upload date ({today}) recorded
              automatically
            </li>
            <li>Uploaded by: {user?.displayName ?? 'you'} (from your sign-in)</li>
            <li>Personal information is removed automatically before any report is written.</li>
          </ul>
        </details>
      </section>
    </form>
  );
}
