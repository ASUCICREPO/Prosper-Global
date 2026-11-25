'use client';

/**
 * FileReport — Figma "06 File report" tab: summary, location mentioned and the
 * identified needs (sector, priority pill, one-line summary, supporting quote).
 */

import { Badge } from '@/components/ui/badge';
import type { RecordingAnalysis, RecordingNeed } from '@/types';

export const SECTOR_LABELS: Record<string, string> = {
  food: 'Food security',
  water: 'Water & sanitation',
  shelter: 'Shelter',
  health: 'Health',
  education: 'Education',
  protection: 'Protection',
  livelihood: 'Livelihoods & cash',
  other: 'Other needs',
};

export function sectorLabel(category: string): string {
  return SECTOR_LABELS[category.toLowerCase()] ?? category.charAt(0).toUpperCase() + category.slice(1);
}

const SEVERITY: Record<string, { label: string; variant: 'destructive' | 'warning' | 'muted' }> = {
  critical: { label: 'Critical', variant: 'destructive' },
  high: { label: 'High', variant: 'destructive' },
  medium: { label: 'Medium', variant: 'warning' },
  low: { label: 'Low', variant: 'muted' },
};

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low'];

function Overline({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">{children}</h3>;
}

function quoteText(q: string) {
  const t = q.trim().replace(/^["“”]+|["“”]+$/g, '');
  return t ? `“${t}”` : '';
}

function NeedItem({ need }: { need: RecordingNeed }) {
  const sev = SEVERITY[need.severity.toLowerCase()] ?? SEVERITY.low;
  return (
    <li className="flex flex-col gap-2 border-b border-divider py-4 last:border-b-0">
      <div className="flex items-center gap-2.5">
        <span className="text-base font-semibold">{sectorLabel(need.category)}</span>
        <Badge variant={sev.variant}>{sev.label}</Badge>
      </div>
      {need.description && <p className="text-sm text-muted-foreground">{need.description}</p>}
      {need.quote && <p className="font-serif text-base leading-[1.5]">{quoteText(need.quote)}</p>}
    </li>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-[15px] leading-[1.6]">
      {items.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </ul>
  );
}

export default function FileReport({ analysis, location }: { analysis: RecordingAnalysis; location: string }) {
  const needs = [...analysis.needs].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity.toLowerCase()) - SEVERITY_ORDER.indexOf(b.severity.toLowerCase()),
  );
  const quotes = analysis.keyQuotes.filter(Boolean);

  return (
    <div className="flex flex-col gap-2" data-testid="file-report">
      <Overline>Summary</Overline>
      <p className="max-w-[700px] text-base leading-[1.62]">
        {analysis.summary || (
          <span className="text-muted-foreground">No summary for this file — it was analysed before summaries were added.</span>
        )}
      </p>

      <div className="h-5" />
      <Overline>Location</Overline>
      <p className="text-base leading-[1.62]">{location || analysis.locationMentioned || 'Unknown location'}</p>

      <div className="h-5" />
      <Overline>Identified needs</Overline>
      {needs.length ? (
        <ul>
          {needs.map((n, i) => (
            <NeedItem key={`${n.category}-${i}`} need={n} />
          ))}
        </ul>
      ) : (
        <p className="rounded-md bg-warning-soft px-3.5 py-2.5 text-sm text-warning">
          Little detail — no needs could be identified in this recording.
        </p>
      )}

      {analysis.urgentIssues.length > 0 && (
        <>
          <div className="h-3" />
          <Overline>Urgent issues</Overline>
          <List items={analysis.urgentIssues} />
        </>
      )}
      {analysis.recommendations.length > 0 && (
        <>
          <div className="h-5" />
          <Overline>Recommendations</Overline>
          <List items={analysis.recommendations} />
        </>
      )}
      {quotes.length > 0 && !needs.some((n) => n.quote) && (
        <>
          <div className="h-5" />
          <Overline>In their words</Overline>
          {quotes.slice(0, 4).map((q, i) => (
            <blockquote key={i} className="border-l-2 border-input py-1 pl-4 font-serif text-base leading-[1.5]">
              {quoteText(q)}
            </blockquote>
          ))}
        </>
      )}
    </div>
  );
}

/** Standalone HTML of the file report, for "Download report". */
export function fileReportHtml(fileName: string, analysis: RecordingAnalysis, location: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const needs = analysis.needs
    .map(
      (n) =>
        `<li><strong>${esc(sectorLabel(n.category))}</strong> (${esc(n.severity)})<br>${esc(n.description)}${
          n.quote ? `<br><em>${esc(quoteText(n.quote))}</em>` : ''
        }</li>`,
    )
    .join('');
  const list = (items: string[]) => (items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '<p>None.</p>');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(fileName)} — file report</title>
<style>body{font-family:'IBM Plex Sans',Arial,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#16201d;line-height:1.6}
h1{font-size:24px}h2{font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#55625d;margin-top:28px}li{margin:10px 0}</style></head>
<body><h1>${esc(fileName)}</h1><p style="color:#55625d">Anonymized file report · ACoRN</p>
<h2>Summary</h2><p>${esc(analysis.summary || '—')}</p>
<h2>Location</h2><p>${esc(location || analysis.locationMentioned || 'Unknown location')}</p>
<h2>Identified needs</h2>${needs ? `<ul>${needs}</ul>` : '<p>No needs identified.</p>'}
<h2>Urgent issues</h2>${list(analysis.urgentIssues)}
<h2>Recommendations</h2>${list(analysis.recommendations)}
</body></html>`;
}
