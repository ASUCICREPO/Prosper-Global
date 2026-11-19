"""Report HTML — one self-contained, print-friendly written report (no scripts), ~4-5 pages.

Modelled on NGO consultation reports: executive summary · 1 background and method (with
Table 1, interviews by location) · 2 key findings (Figure 1, needs by sector; findings at a
glance; one written sub-section per finding) · 3 differences between locations · 4
conclusion · 5 recommendations · annex: recordings included (R1, R2… cited throughout).

Decision: figures live inside the written report | every table, chart and "X of N
interviews" is computed by code from the per-interview data and cited recordings; Claude
writes the prose around them.

When Claude's written analysis is unavailable, the same structure is built from the
figures and the per-interview notes, with a note saying so.
"""

import html
from datetime import date

PRIORITY_LABEL = {'immediate': 'Act now', 'short-term': 'Next few weeks', 'longer-term': 'Longer term'}

CSS = """
:root{--brand:#0e6b58;--brand-soft:#e3f0ec;--ink:#16201d;--muted:#55625d;--line:#dde2de;--subtle:#f8f9f7}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:var(--ink);font:15px/1.65 'IBM Plex Sans',-apple-system,'Segoe UI',Roboto,Arial,sans-serif}
main{max-width:820px;margin:0 auto;padding:8px 32px 40px}
h1,h2,h3{font-family:'IBM Plex Serif',Georgia,serif;font-weight:600;line-height:1.25}
h1{font-size:30px;margin:4px 0 8px}
h2{font-size:21px;margin:34px 0 10px;color:var(--brand)}
h3{font-size:16.5px;margin:22px 0 6px}
p{margin:0 0 11px;text-align:justify;hyphens:auto}
.overline{color:var(--brand);font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;margin:24px 0 0}
.meta{color:var(--muted);font-size:14px;text-align:left}
.note{background:var(--subtle);border:1px solid var(--line);border-radius:10px;padding:10px 14px;font-size:13px;color:var(--muted);margin:12px 0}
.note.warn{background:#fbefdd;border-color:#f1d3a6;color:#7a4508}
.caption{font-size:12.5px;font-style:italic;color:var(--brand);margin:14px 0 4px}
table{width:100%;border-collapse:collapse;font-size:13.5px;margin:2px 0 14px}
th{text-align:left;font-size:12px;color:#fff;background:var(--brand);padding:6px 8px;font-weight:600}
td{border-bottom:1px solid var(--line);padding:6px 8px;vertical-align:top}
td.n,th.n{text-align:right;white-space:nowrap}
.chart{margin:4px 0 14px}
.bar{display:grid;grid-template-columns:130px 1fr 92px;gap:10px;align-items:center;font-size:13px;margin:3px 0}
.bar .track{background:var(--subtle);border-radius:4px;height:14px}
.bar .fill{background:var(--brand);border-radius:4px;height:14px}
.bar .v{color:var(--muted);font-family:'IBM Plex Mono',monospace;font-size:12px}
.evidence{font-size:12.5px;color:var(--muted);margin:-4px 0 10px;text-align:left}
.refs a{color:var(--brand);text-decoration:none;font-family:'IBM Plex Mono',monospace}
blockquote{margin:6px 0 12px;padding:8px 14px;border-left:3px solid var(--brand);background:var(--brand-soft);font-family:'IBM Plex Serif',Georgia,serif;font-style:italic}
blockquote cite{display:block;font-style:normal;font-family:'IBM Plex Sans',sans-serif;font-size:12px;color:var(--muted);margin-top:2px}
.rec{margin:0 0 9px}
ul{margin:4px 0 12px;padding-left:20px}li{margin:3px 0}
.annex td{font-size:12.5px}
footer{max-width:820px;margin:0 auto;padding:16px 32px 32px;color:var(--muted);font-size:12px;border-top:1px solid var(--line)}
@page{size:A4;margin:18mm 16mm}
@media print{main{padding:0}h2,h3{break-after:avoid}blockquote,table,.chart{break-inside:avoid}.annex{break-before:page}}
"""


def _e(value):
    return html.escape(str(value), quote=True)


def _day(iso):
    try:
        d = date.fromisoformat(str(iso)[:10])
        return f'{d.day} {d.strftime("%b %Y")}'
    except ValueError:
        return str(iso or '')


def _sentence(text):
    text = str(text).strip()
    return text if not text or text[-1] in '.!?' else text + '.'


def _paragraphs(items):
    return ''.join(f'<p>{_e(p)}</p>' for p in items)


def _list(items):
    return '<ul>' + ''.join(f'<li>{_e(i)}</li>' for i in items) + '</ul>' if items else ''


def _plural(n, word):
    return f'{n} {word}{"" if n == 1 else "s"}'


class Refs:
    """Recording ids → R1, R2… (in the order of the annex)."""

    def __init__(self, recordings):
        self.labels = {r['assessmentId']: f'R{i}' for i, r in enumerate(recordings, start=1)}

    def __call__(self, ids):
        labels = [self.labels[i] for i in ids or [] if i in self.labels]
        return '<span class="refs">' + ', '.join(f'<a href="#{l}">{l}</a>' for l in labels) + '</span>' if labels else ''


# ─── Figures (computed by code) ─────────────────────────────────────────────

def _locations_table(aggregated):
    rows = ''.join(
        f'<tr><td>{_e(name)}</td><td class="n">{s["recordingCount"]}</td><td class="n">{s["totalNeeds"]}</td>'
        f'<td class="n">{s["severities"]["critical"]}</td></tr>'
        for name, s in aggregated['locations'].items())
    o = aggregated['overall']
    total = (f'<tr><td><b>Total</b></td><td class="n"><b>{o["recordingCount"]}</b></td><td class="n"><b>{o["totalNeeds"]}</b></td>'
             f'<td class="n"><b>{o["severities"]["critical"]}</b></td></tr>') if len(aggregated['locations']) > 1 else ''
    return ('<p class="caption">Table 1: Interviews and needs identified, by location</p>'
            '<table><tr><th>Location</th><th class="n">Interviews</th><th class="n">Needs identified</th>'
            f'<th class="n">Critical needs</th></tr>{rows}{total}</table>')


def _sector_chart(aggregated):
    total = aggregated['overall']['recordingCount']
    sectors = aggregated['overall'].get('sectorInterviews') or []
    if not sectors or not total:
        return ''
    bars = ''.join(
        f'<div class="bar"><span>{_e(str(sector).title())}</span>'
        f'<div class="track"><div class="fill" style="width:{round(100 * n / total)}%"></div></div>'
        f'<span class="v">{n} of {total}</span></div>'
        for sector, n in sectors)
    return (f'<p class="caption">Figure 1: Needs raised, by sector (number of interviews, n={total})</p>'
            f'<div class="chart" role="img" aria-label="Interviews raising each sector of need">{bars}</div>')


def _findings_table(findings, total, locations_of):
    rows = ''.join(
        f'<tr><td>{i}. {_e(f["title"])}</td><td>{_e(", ".join(locations_of(f["recordingIds"])) or "—")}</td>'
        f'<td class="n">{len(f["recordingIds"])} of {total}</td></tr>'
        for i, f in enumerate(findings, start=1) if f['recordingIds'])
    if not rows:
        return ''
    return ('<p class="caption">Table 2: Key findings at a glance</p>'
            '<table><tr><th>Finding</th><th>Locations</th><th class="n">Interviews</th></tr>' + rows + '</table>')


# ─── Sections ───────────────────────────────────────────────────────────────

def _method(aggregated, written, upload_date_of):
    o = aggregated['overall']
    locations = list(aggregated['locations'])
    days = sorted(filter(None, (upload_date_of(r) for r in aggregated['recordings'])))
    when = ''
    if days:
        when = f' uploaded on {_day(days[0])}' if days[0] == days[-1] else f' uploaded between {_day(days[0])} and {_day(days[-1])}'
    where = locations[0] if len(locations) == 1 else f'{len(locations)} locations ({", ".join(locations)})'
    when = f',{when}' if when and len(locations) > 1 else when
    text = (f'This report draws on {_plural(o["recordingCount"], "recorded interview")} from {where}{when}. '
            'Each recording was transcribed, translated into English and anonymized before any analysis, '
            'and structured notes were made for every interview (needs, their severity, people affected and '
            'key quotes). All figures in this report were computed from those notes.')
    if written:
        v = written['verification']
        kept = v['quotesChecked'] - v['quotesRemoved']
        text += (' The written analysis was drafted with AI from the anonymized transcripts, one location at a time, '
                 f'and checked: every quote was matched word for word against the transcripts ({kept} kept'
                 + (f', {v["quotesRemoved"]} removed because they could not be found).' if v['quotesRemoved'] else ').'))
    text += (' Counts such as "raised in 5 of 8 interviews" refer to the number of interviews in which an issue '
             'appeared at least once, not the number of people who raised it.')
    limitations = ' '.join(_sentence(l) for l in (written['report']['limitations'] if written else []))
    return (f'<h2>1. Background and method</h2><p>{_e(text)}</p>'
            + (f'<p><b>Limitations.</b> {_e(limitations)}</p>' if limitations else '')
            + _locations_table(aggregated))


def _finding(number, f, refs, locations_of, total, recording_location):
    quote = ''
    if f.get('quote'):
        q = f['quote']
        where = recording_location(q['recordingId'])
        quote = (f'<blockquote>&ldquo;{_e(q["quote"])}&rdquo;<cite>— Interview {refs([q["recordingId"]])}'
                 f'{", " + _e(where) if where else ""}</cite></blockquote>')
    evidence = ''
    if f['recordingIds']:
        places = ', '.join(locations_of(f['recordingIds']))
        evidence = (f'<p class="evidence">Raised in {len(f["recordingIds"])} of {total} interviews'
                    f'{" · " + _e(places) if places else ""} · Sources: {refs(f["recordingIds"])}</p>')
    return f'<h3>2.{number} {_e(f["title"])}</h3>{_paragraphs(f["paragraphs"])}{quote}{evidence}'


def _recommendations(recs, refs):
    out, number = [], 0
    for priority in ('immediate', 'short-term', 'longer-term'):
        group = [r for r in recs if r['priority'] == priority]
        if not group:
            continue
        out.append(f'<h3>{PRIORITY_LABEL[priority]}</h3>')
        for r in group:
            number += 1
            sources = refs(r['recordingIds'])
            out.append(f'<p class="rec"><b>{number}. {_e(_sentence(r["title"]).rstrip("."))}:</b> {_e(r["detail"])}'
                       f'{" (" + sources + ")" if sources else ""}</p>')
    return ''.join(out)


def _figures_only_notes(aggregated):
    """Fallback when the AI analysis is unavailable: the per-interview notes, by location."""
    parts = []
    for name, s in aggregated['locations'].items():
        quotes = ''.join(f'<blockquote>&ldquo;{_e(q)}&rdquo;</blockquote>' for q in s['keyQuotes'][:2])
        parts.append(f'<h3>{_e(name)}</h3>'
                     + (f'<p class="meta">Urgent issues</p>{_list(s["urgentIssues"][:6])}' if s['urgentIssues'] else '')
                     + (f'<p class="meta">Suggested in the interviews</p>{_list(s["recommendations"][:6])}' if s['recommendations'] else '')
                     + quotes)
    return '<h2>2. Notes from the interviews</h2>' + _sector_chart(aggregated) + ''.join(parts)


def _annex(recordings, refs, location_of, date_of, upload_date_of):
    rows = ''.join(
        f'<tr id="{refs.labels[r["assessmentId"]]}"><td><b>{refs.labels[r["assessmentId"]]}</b></td>'
        f'<td style="font-family:\'IBM Plex Mono\',monospace">{_e(r.get("fileName", ""))}</td>'
        f'<td>{_e(location_of(r))}</td><td>{_e(_day(date_of(r)) if date_of(r) else "—")}</td><td>{_e(_day(upload_date_of(r)))}</td></tr>'
        for r in recordings)
    return ('<section class="annex"><h2>Annex: Recordings included</h2><table><tr><th>Ref</th><th>File</th><th>Location</th>'
            f'<th>Interview date</th><th>Uploaded</th></tr>{rows}</table></section>')


def build_html(program, meta, aggregated, written, location_of, date_of, upload_date_of):
    """Full report page. `written` is the writer's output, or None for figures only."""
    refs = Refs(aggregated['recordings'])
    by_id = {r['assessmentId']: r for r in aggregated['recordings']}
    total = aggregated['overall']['recordingCount']
    name = program.get('name', 'Program')
    focus = meta.get('focus') or ''
    batch = meta.get('batch')

    def locations_of(ids):
        return list(dict.fromkeys(location_of(by_id[i]) for i in ids if i in by_id))

    def recording_location(rec_id):
        return location_of(by_id[rec_id]) if rec_id in by_id else ''

    notes = ''
    if batch:
        failed = batch.get('failedFiles') or []
        notes += (f'<div class="note">Generated automatically after an upload of {batch["expected"]} recording(s) by '
                  f'{_e(batch.get("uploadedBy") or "a team member")}.'
                  + (f' {len(failed)} could not be processed and are not included: {_e(", ".join(failed))}.' if failed else '')
                  + '</div>')
    if focus:
        notes += f'<div class="note"><b>Focus requested:</b> {_e(focus)}</div>'

    if written:
        report = written['report']
        findings = report['findings']
        body = (
            '<h2>Executive summary</h2>' + _paragraphs(report['executiveSummary'])
            + _method(aggregated, written, upload_date_of)
            + '<h2>2. Key findings</h2>' + _sector_chart(aggregated) + _findings_table(findings, total, locations_of)
            + ''.join(_finding(i, f, refs, locations_of, total, recording_location) for i, f in enumerate(findings, start=1))
        )
        section = 3
        if report['locationDifferences'] and len(aggregated['locations']) > 1:
            body += f'<h2>{section}. Differences between locations</h2>' + _paragraphs(report['locationDifferences'])
            section += 1
        if report['conclusion']:
            body += f'<h2>{section}. Conclusion</h2>' + _paragraphs(report['conclusion'])
            section += 1
        if report['recommendations']:
            body += f'<h2>{section}. Recommendations</h2>' + _recommendations(report['recommendations'], refs)
    else:
        notes += ('<div class="note warn">The written analysis could not be produced this time, so this version shows '
                  'the figures and the notes from each interview. Generate the report again to add the written analysis.</div>')
        body = _method(aggregated, None, upload_date_of) + _figures_only_notes(aggregated)

    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{_e(name)} — Consultation report v{meta['version']}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono&family=IBM+Plex+Sans:wght@400;600&family=IBM+Plex+Serif:ital,wght@0,600;1,400&display=swap" rel="stylesheet">
<style>{CSS}</style></head>
<body><main>
<p class="overline">Community consultation report · v{meta['version']}</p>
<h1>{_e(name)}</h1>
<p class="meta">{_e(meta['scopeLabel'])} · {_plural(total, 'interview')} · {_plural(len(aggregated['locations']), 'location')} · Generated {_e(meta['generatedAtLabel'])}</p>
{notes}
{body}
{_annex(aggregated['recordings'], refs, location_of, date_of, upload_date_of)}
</main>
<footer>Report {_e(meta['reportId'])} · {_e(meta['trigger'])} · Personal information was removed before analysis.</footer>
</body></html>"""
