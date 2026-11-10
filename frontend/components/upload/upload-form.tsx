'use client';

/**
 * UploadForm — upload one or more recordings tagged with a program name.
 *
 * The program works like a tag: pick an existing name or type a new one (the first
 * upload creates it). The optional location applies to the whole upload batch; when
 * blank, the location of each recording is detected from the interview.
 * All files in one submit share a batch id → one report version for the batch.
 * The uploader is the signed-in Cognito user (recorded server-side from the token).
 * One file → its recording page; several → the program page.
 */

import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertCircle, FileAudio, Loader2, ShieldCheck, Sparkles, UploadCloud, UserRound, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { useAuth } from '@/contexts/auth-context';
import { usePrograms } from '@/hooks/use-programs';
import { errorMessage } from '@/lib/api-client';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '@/lib/constants/pipeline';
import { normaliseProgramName } from '@/lib/services/programs';
import { completeUploadBatch } from '@/lib/services/reports';
import { newBatchId, startPipeline, uploadRecording } from '@/lib/services/uploads';
import { cn, formatBytes } from '@/lib/utils';

type FieldErrors = Partial<Record<'program' | 'files', string>>;

export default function UploadForm({ initialProgramId = '' }: { initialProgramId?: string }) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { data: programs } = usePrograms();
  const { user } = useAuth();

  const [programName, setProgramName] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [location, setLocation] = useState('');
  const [language, setLanguage] = useState<SupportedLanguage | ''>('');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errors, setErrors] = useState<FieldErrors>({});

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
    () =>
      (programs ?? []).map((p) => ({
        value: p.name,
        meta: `${p.recordingCount ?? 0} recording${p.recordingCount === 1 ? '' : 's'}`,
      })),
    [programs],
  );
  const locationOptions = useMemo<ComboboxOption[]>(() => (program?.locations ?? []).map((loc) => ({ value: loc })), [program]);
  const isNewProgram =!!programName.trim() && !!programs && !program;
  const clearError = (key: keyof FieldErrors) => setErrors((prev) => ({ ...prev, [key]: undefined }));

  const addFiles = (incoming: FileList | File[]) => {
    const audio = Array.from(incoming).filter((f) => f.type.startsWith('audio/'));
    if (audio.length === 0) {
      setErrors((prev) => ({ ...prev, files: 'Only audio files can be uploaded.' }));
      return;
    }
    setFiles((prev) => [...prev, ...audio]);
    clearError('files');
  };

  const validate = (): boolean => {
    const next: FieldErrors = {};
    if (!normaliseProgramName(programName)) next.program = 'Enter a program name.';
    if (files.length === 0) next.files = 'Select at least one audio file.';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setUploading(true);
    setProgress(0);
    // Location is optional and applies to the whole batch; blank → detected per interview.
    // Interview date is optional; blank → the upload date is used for date filters.
    const metadata = {
      ...(location.trim() ? { location: location.trim() } : {}),
      language: language || undefined,
      ...(date ? { date } : {}),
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
    for (const [i, file] of files.entries()) {
      try {
        const { recordingId, programId } = await uploadRecording(file, name, metadata, batchId);
        uploadedProgramId = programId;
        await startPipeline(recordingId);
        ids.push(recordingId); // only recordings that are actually processing count toward the batch
      } catch (err) {
        failures.push(`${file.name}: ${errorMessage(err, 'Upload failed')}`);
      }
      setProgress(((i + 1) / files.length) * 100);
    }

    if (ids.length > 0) {
      try {
        await completeUploadBatch(uploadedProgramId, batchId, ids.length);
      } catch (err) {
        toast.warning('Uploaded, but the automatic report could not be scheduled', {
          description: `${errorMessage(err)} — you can generate the report from the program's Reports tab.`,
        });
      }
    }
    setUploading(false);

    if (ids.length === 0) {
      toast.error('Upload failed', { description: failures[0] });
      return;
    }
    if (failures.length) toast.warning(`${failures.length} file(s) failed`, { description: failures.join('\n') });
    toast.success(ids.length === 1 ? 'Upload complete — processing started' : `${ids.length} recordings uploaded — processing started`, {
      description: 'One report version is created when all of them have finished.',
    });
    router.push(ids.length === 1 && files.length === 1 ? `/recordings/${ids[0]}` : `/programs/${uploadedProgramId}`);
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5">
      {/* Program */}
      <div>
        <Label htmlFor="program">
          Program <span className="text-destructive">*</span>
        </Label>
        <Combobox
          id="program"
          value={programName}
          onValueChange={(v) => {
            setProgramName(v);
            clearError('program');
          }}
          options={programOptions}
          createLabel="New program"
          placeholder={programs?.length ? 'Choose an existing program or type a new name' : 'e.g. Eastern Region 2026'}
          aria-invalid={!!errors.program}
          data-testid="upload-program-input"
        />
        {errors.program ? (
          <p className="mt-1 text-xs text-destructive">{errors.program}</p>
        ) : isNewProgram ? (
          <p className="mt-1 inline-flex items-center gap-1 text-xs text-primary" data-testid="new-program-hint">
            <Sparkles className="size-3" aria-hidden="true" /> New program — it will be created with this upload.
          </p>
        ) : program ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Adding to <span className="font-medium text-foreground">{program.name}</span> · {program.recordingCount ?? 0} recordings,{' '}
            {program.locations.length} locations
          </p>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">Recordings with the same program name are reported together.</p>
        )}
      </div>

      {/* Files */}
      <div>
        <Label htmlFor="audio-file">
          Audio files <span className="text-destructive">*</span>
        </Label>
        <div
          role="button"
          tabIndex={0}
          aria-label="Drop audio files here or click to browse"
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInputRef.current?.click()}
          onDragOver={(e: DragEvent) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e: DragEvent) => {
            e.preventDefault();
            setIsDragOver(false);
            addFiles(e.dataTransfer.files);
          }}
          className={cn(
            'flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            isDragOver
              ? 'border-primary bg-primary/5'
              : errors.files
                ? 'border-destructive/50 bg-destructive/5'
                : files.length > 0
                  ? 'border-success/50 bg-success/5'
                  : 'border-input bg-muted/40 hover:border-primary hover:bg-primary/5',
          )}
        >
          <input
            ref={fileInputRef}
            id="audio-file"
            type="file"
            accept="audio/*"
            multiple
            className="hidden"
            onChange={(e) => e.target.files && addFiles(e.target.files)}
            data-testid="upload-file-input"
          />
          <UploadCloud className="mb-2 size-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">Drag &amp; drop audio files, or click to browse</p>
          <p className="mt-1 text-xs text-muted-foreground">MP3, WAV, M4A, OGG, FLAC · long recordings supported</p>
        </div>
        {errors.files && <p className="mt-1 text-xs text-destructive">{errors.files}</p>}
        {files.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md bg-muted px-3 py-1.5 text-sm">
                <FileAudio className="size-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="flex-1 truncate">{f.name}</span>
                <span className="text-xs text-muted-foreground">{formatBytes(f.size)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== i))}
                  aria-label={`Remove ${f.name}`}
                  disabled={uploading}
                >
                  <X className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Location + uploader */}
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="location">
            Location <span className="font-normal text-muted-foreground">(optional)</span>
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
              ? files.length > 1
                ? `Applies to all ${files.length} files in this upload.`
                : 'Applies to every file in this upload.'
              : 'Leave blank to detect the location from what is said in each recording.'}
          </p>
        </div>
        <div>
          <Label>Uploaded by</Label>
          <div className="flex h-10 items-center gap-2 rounded-md border border-input bg-muted/50 px-3 text-sm" data-testid="upload-uploaded-by">
            <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{user?.displayName ?? 'Signed-in user'}</span>
          </div>
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="language">Language</Label>
          <Select id="language" value={language} onChange={(e) => setLanguage(e.target.value as SupportedLanguage | '')} data-testid="upload-language-select">
            <option value="">Detect automatically</option>
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.value} value={lang.value}>
                {lang.label} ({lang.value})
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="interview-date">Interview date</Label>
          <Input id="interview-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="upload-date-input" />
        </div>
      </div>

      <div>
        <Label htmlFor="notes">Notes</Label>
        <Textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes about the interview…" />
      </div>

      {uploading && files.length > 1 && (
        <div>
          <div className="mb-1 flex justify-between text-xs text-muted-foreground">
            <span>Uploading {files.length} files…</span>
            <span>{Math.round(progress)}%</span>
          </div>
          <Progress value={progress} label="Upload progress" />
        </div>
      )}

      {Object.values(errors).some(Boolean) && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>Please fix the highlighted fields.</AlertDescription>
        </Alert>
      )}

      <Alert variant="info">
        <ShieldCheck />
        <AlertDescription>
          Personal information is removed automatically before analysis. Each recording is added to the program&apos;s
          consolidated report when processing finishes.
        </AlertDescription>
      </Alert>

      <Button type="submit" size="lg" className="w-full" disabled={uploading} data-testid="upload-submit-btn">
        {uploading ? <Loader2 className="animate-spin" /> : <UploadCloud />}
        {uploading ? 'Uploading…' : files.length > 1 ? `Upload ${files.length} recordings` : 'Upload recording'}
      </Button>
    </form>
  );
}
