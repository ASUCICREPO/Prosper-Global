import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge Tailwind class names, letting later classes override earlier ones. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Human-readable file size, e.g. "8.1 KB". Empty string when unknown. */
export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function toDate(iso?: string): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "Nov 3, 2026, 9:33 AM" */
export function formatDateTime(iso?: string, month: 'short' | 'long' = 'short'): string {
  const d = toDate(iso);
  if (!d) return iso ?? '';
  return d.toLocaleString(undefined, { year: 'numeric', month, day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** "just now", "5 min ago", "3 h ago", or a short date. */
export function timeAgo(iso?: string): string {
  const d = toDate(iso);
  if (!d) return '';
  const minutes = Math.round((Date.now() - d.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Elapsed time between two instants (default: until now), e.g. "1m 34s". */
export function formatElapsed(fromIso?: string, toIso?: string): string {
  const from = toDate(fromIso);
  if (!from) return '';
  const to = toDate(toIso) ?? new Date();
  const sec = Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${sec % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** Figma table format: "Oct 24, 10:42". */
export function formatShortDateTime(iso?: string): string {
  const d = toDate(iso);
  if (!d) return '';
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

function parseDay(day?: string): Date | null {
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00`) : null;
}

/** "24 Oct 2026" from YYYY-MM-DD. */
export function formatDay(day?: string): string {
  const d = parseDay(day);
  return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : day ?? '';
}

/** Figma date range: "1–24 Oct 2026", "29 Sep – 17 Oct 2026", "8 Sep 2026". */
export function formatDayRange(from?: string, to?: string): string {
  const a = parseDay(from);
  const b = parseDay(to);
  if (!a && !b) return '';
  if (!a || !b || from === to) return formatDay(from || to);
  const sameYear = a.getFullYear() === b.getFullYear();
  if (sameYear && a.getMonth() === b.getMonth()) {
    return `${a.getDate()}–${b.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }
  const left = a.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  return `${left} – ${formatDay(to)}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar day as YYYY-MM-DD (what <input type="date"> uses). */
export function localDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** File name with the local date and time in front: "2026-11-23_143012_interview.mp3". */
export function timestampedFileName(name: string, d: Date = new Date()): string {
  return `${localDay(d)}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${name}`;
}
