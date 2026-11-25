"""Report HTML — one self-contained, print-friendly written report (no scripts), ~4-5 pages.

Modelled on NGO consultation reports: executive summary · 1 background and method (with
Table 1, interviews by location) · 2 key findings (bar charts: needs by sector and, when the
interviews differ, key findings at a glance; one written sub-section per finding) · 3 differences between locations · 4
conclusion · 5 recommendations · annex: recordings included (R1, R2… cited throughout).

Decision: figures live inside the written report | every table, chart and "X of N
interviews" is computed by code from the per-interview data and cited recordings; Claude
writes the prose around them.

Decision: a chart only where it shows a difference | with one interview (or when every
  finding is in every interview) counts of interviews give identical full bars, "1 of 1".
  Sectors are therefore compared by number of needs, and the findings chart is left out
  when its bars would all be equal.

A focused report leaves out the sector chart (it would look like the general report) and
adds a short note on other urgent needs.

When Claude's written analysis is unavailable, the same structure is built from the
figures and the per-interview notes, with a note saying so.
"""

import html
from datetime import date

import request_plan

SECTOR_LABEL = {'food': 'Food security', 'water': 'Water & sanitation', 'shelter': 'Shelter', 'health': 'Health',
                'education': 'Education', 'protection': 'Protection', 'livelihood': 'Livelihoods & cash',
                'livelihoods': 'Livelihoods & cash', 'other': 'Other needs'}
UNKNOWN_LOCATION = 'Unknown location'  # common.recording_location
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
.bar{display:grid;grid-template-columns:150px 1fr 48px 56px;gap:12px;align-items:center;font-size:13px;padding:5px 0}
.bar.many{grid-template-columns:150px 1fr 48px 56px 76px}
.bar.head{font-size:11.5px;color:var(--muted);border-bottom:1px solid var(--line);padding-bottom:5px;margin-bottom:4px}
.bar .track{display:flex;gap:2px;height:12px}
.bar .fill{background:var(--brand);height:12px;min-width:2px}
.bar .fill.rest{background:#8cc3b3}
.bar .fill:last-child{border-radius:0 4px 4px 0}
.bar .v{text-align:right;font-variant-numeric:tabular-nums}
.bar.finding{grid-template-columns:minmax(0,50%) 1fr 76px;line-height:1.35}
.bar small{display:block;color:var(--muted);font-size:11.5px}
.legend{display:flex;gap:18px;font-size:12px;color:var(--muted);margin:2px 0 8px}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;background:var(--brand);vertical-align:-1px}
.legend i.rest{background:#8cc3b3}
.fill,.legend i,th,blockquote,.note{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.evidence{font-size:12.5px;color:var(--muted);margin:-4px 0 10px;text-align:left}
.refs a{color:var(--brand);text-decoration:none;font-family:'IBM Plex Mono',monospace}
blockquote{margin:6px 0 12px;padding:8px 14px;border-left:3px solid var(--brand);background:var(--brand-soft);font-family:'IBM Plex Serif',Georgia,serif;font-style:italic}
blockquote cite{display:block;font-style:normal;font-family:'IBM Plex Sans',sans-serif;font-size:12px;color:var(--muted);margin-top:2px}
.rec{margin:0 0 9px}
ul{margin:4px 0 12px;padding-left:20px}li{margin:3px 0}
.annex td{font-size:12.5px}
footer{max-width:820px;margin:0 auto;padding:16px 32px 32px;color:var(--muted);font-size:12px;border-top:1px solid var(--line)}
@page{size:A4;margin:18mm 16mm}
@media print{main{padding:0}h2,h3,.caption{break-after:avoid}blockquote,table,.chart{break-inside:avoid}.annex{break-before:page}}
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


def recording_labels(recordings):
    """Recording ids → R1, R2… (in the order of the annex). The written analysis cites these."""
    return {r['assessmentId']: f'R{i}' for i, r in enumerate(recordings, start=1)}


class Refs:
    """Links from R1, R2… to the annex."""

    def __init__(self, recordings):
        self.labels = recording_labels(recordings)
        self.known = set(self.labels.values())

    def __call__(self, cited):
        labels = [label for label in cited or [] if label in self.known]
        return '<span class="refs">' + ', '.join(f'<a href="#{l}">{l}</a>' for l in labels) + '</span>' if labels else ''


def _place(location):
    """A location to print, or '' when the recording has none."""
    return '' if location == UNKNOWN_LOCATION else location


# ─── Figures (computed by code) ─────────────────────────────────────────────

def _locations_table(aggregated):
    rows = ''.join(
        f'<tr><td>{_e(_place(name) or "Not recorded")}</td><td class="n">{s["recordingCount"]}</td><td class="n">{s["totalNeeds"]}</td>'
        f'<td class="n">{s["severities"]["critical"]}</td></tr>'
        for name, s in aggregated['locations'].items())
    o = aggregated['overall']
    total = (f'<tr><td><b>Total</b></td><td class="n"><b>{o["recordingCount"]}</b></td><td class="n"><b>{o["totalNeeds"]}</b></td>'
             f'<td class="n"><b>{o["severities"]["critical"]}</b></td></tr>') if len(aggregated['locations']) > 1 else ''
    return ('<p class="caption">Table 1: Interviews and needs identified, by location</p>'
            '<table><tr><th>Location</th><th class="n">Interviews</th><th class="n">Needs identified</th>'
            f'<th class="n">Critical needs</th></tr>{rows}{total}</table>')


def _sector_chart(aggregated, figure=1):
    """Needs identified per sector, critical ones first in the bar; interviews when there are several."""
    overall = aggregated['overall']
    total = overall['recordingCount']
    sectors = sorted(overall.get('categories') or [], key=lambda c: (c[0] == 'other', -c[1]))
    if not sectors or not total:
        return ''
    longest = max(n for _, n in sectors)
    critical_of = overall.get('sectorCritical') or {}
    interviews_of = dict(overall.get('sectorInterviews') or [])
    many = total > 1
    row = 'bar many' if many else 'bar'
    bars = ''
    for sector, n in sectors:
        label = SECTOR_LABEL.get(sector, str(sector).title())
        critical = critical_of.get(sector, 0)
        segments = ''.join(f'<div class="fill{cls}" style="width:{100 * count / longest:.1f}%"></div>'
                           for count, cls in ((critical, ''), (n - critical, ' rest')) if count)
        bars += (f'<div class="{row}" title="{_e(label)}: {_plural(n, "need")}, {critical} critical"><span>{_e(label)}</span>'
                 f'<div class="track">{segments}</div><span class="v">{n}</span><span class="v">{critical}</span>'
                 + (f'<span class="v">{interviews_of.get(sector, 0)} of {total}</span>' if many else '') + '</div>')
    head = (f'<div class="{row} head"><span>Sector</span><div></div><span class="v">Needs</span><span class="v">Critical</span>'
            + ('<span class="v">Interviews</span>' if many else '') + '</div>')
    return (f'<p class="caption">Figure {figure}: Needs identified, by sector</p>'
            '<div class="legend"><span><i></i>Critical</span><span><i class="rest"></i>High, medium or low</span></div>'
            f'<div class="chart" role="img" aria-label="Needs identified in each sector">{head}{bars}</div>')


def _findings_chart(findings, total, locations_of, figure):
    """Key findings at a glance: interviews supporting each finding (its cited recordings).
    '' when every finding has the same number, because equal bars say nothing."""
    cited = [(i, f) for i, f in enumerate(findings, start=1) if f['recordingIds']]
    if len({len(f['recordingIds']) for _, f in cited}) < 2:
        return ''
    bars = ''
    for i, f in cited:
        n, places = len(f['recordingIds']), '; '.join(locations_of(f['recordingIds']))
        bars += (f'<div class="bar finding" title="{n} of {total} interviews"><span>{i}. {_e(f["title"])}'
                 + (f'<small>{_e(places)}</small>' if places else '')
                 + f'</span><div class="track"><div class="fill" style="width:{100 * n / total:.1f}%"></div></div>'
                 f'<span class="v">{n} of {total}</span></div>')
    head = '<div class="bar finding head"><span>Finding</span><div></div><span class="v">Interviews</span></div>'
    return (f'<p class="caption">Figure {figure}: Key findings at a glance</p>'
            f'<div class="chart" role="img" aria-label="Interviews supporting each key finding">{head}{bars}</div>')


# ─── Sections ───────────────────────────────────────────────────────────────

def _method(aggregated, written, upload_date_of, focus='', emphasis=''):
    o = aggregated['overall']
    locations = [name for name in aggregated['locations'] if _place(name)]
    unplaced = sum(s['recordingCount'] for name, s in aggregated['locations'].items() if not _place(name))
    days = sorted(filter(None, (upload_date_of(r) for r in aggregated['recordings'])))
    when = ''
    if days:
        when = f' uploaded on {_day(days[0])}' if days[0] == days[-1] else f' uploaded between {_day(days[0])} and {_day(days[-1])}'
    where = ''
    if locations:
        where = f' from {locations[0]}' if len(locations) == 1 else f' from {len(locations)} locations ({"; ".join(locations)})'
    when = f',{when}' if when and len(locations) > 1 else when
    text = (f'This report draws on {_plural(o["recordingCount"], "recorded interview")}{where}{when}. '
            + (f'The location was not recorded for {unplaced} of them. ' if unplaced and locations else
               'The location was not recorded. ' if unplaced else '') +
            'Each recording was transcribed, translated into English and anonymized before any analysis, '
            'and structured notes were made for every interview (needs, their severity, people affected and '
            'key quotes). All figures in this report were computed from those notes.')
    if written:
        v = written['verification']
        kept = v['quotesChecked'] - v['quotesRemoved']
        text += (' The written analysis was drafted with AI from the anonymized transcripts, one location at a time, '
                 f'and checked: every quote was matched word for word against the transcripts ({kept} kept'
                 + (f', {v["quotesRemoved"]} removed because {"it" if v["quotesRemoved"] == 1 else "they"} could not be found).' if v['quotesRemoved'] else ').'))
        checked = written.get('figures') or {}
        if checked.get('checked') and not checked.get('failed'):
            text += ' Sentences containing figures were also compared with the transcripts and corrected where they did not match.'
    if written and emphasis:
        text += f' As requested, it covers all needs and gives extra attention to {emphasis}.'
    if written and focus:
        text += (f' This is a focused report on {focus}; Table 1 describes the full interview.'
                 if o['recordingCount'] == 1 else
                 f' This is a focused report: {len(written.get("focusRecordingIds") or [])} of {_plural(o["recordingCount"], "interview")} '
                 f'said something about {focus}. Table 1 describes the full set of interviews.')
    if o['recordingCount'] > 1:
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
    if f['recordingIds'] and total > 1:  # with one interview everything comes from it
        places = ', '.join(locations_of(f['recordingIds']))
        evidence = (f'<p class="evidence">Raised in {len(f["recordingIds"])} of {total} interviews'
                    f'{" · " + _e(places) if places else ""} · Sources: {refs(f["recordingIds"])}</p>')
    return f'<h3>2.{number} {_e(f["title"])}</h3>{_paragraphs(f["paragraphs"])}{quote}{evidence}'


def _recommendations(recs, refs, total):
    out, number = [], 0
    for priority in ('immediate', 'short-term', 'longer-term'):
        group = [r for r in recs if r['priority'] == priority]
        if not group:
            continue
        out.append(f'<h3>{PRIORITY_LABEL[priority]}</h3>')
        for r in group:
            number += 1
            sources = refs(r['recordingIds']) if total > 1 else ''
            out.append(f'<p class="rec"><b>{number}. {_e(_sentence(r["title"]).rstrip("."))}:</b> {_e(r["detail"])}'
                       f'{" (" + sources + ")" if sources else ""}</p>')
    return ''.join(out)


def _figures_only_notes(aggregated):
    """Fallback when the AI analysis is unavailable: the per-interview notes, by location."""
    parts = []
    for name, s in aggregated['locations'].items():
        quotes = ''.join(f'<blockquote>&ldquo;{_e(q)}&rdquo;</blockquote>' for q in s['keyQuotes'][:2])
        parts.append(f'<h3>{_e(_place(name) or "Location not recorded")}</h3>'
                     + (f'<p class="meta">Urgent issues</p>{_list(s["urgentIssues"][:6])}' if s['urgentIssues'] else '')
                     + (f'<p class="meta">Suggested in the interviews</p>{_list(s["recommendations"][:6])}' if s['recommendations'] else '')
                     + quotes)
    return '<h2>2. Notes from the interviews</h2>' + _sector_chart(aggregated) + ''.join(parts)


def _annex(recordings, refs, location_of, date_of, upload_date_of):
    rows = ''.join(
        f'<tr id="{refs.labels[r["assessmentId"]]}"><td><b>{refs.labels[r["assessmentId"]]}</b></td>'
        f'<td style="font-family:\'IBM Plex Mono\',monospace">{_e(r.get("fileName", ""))}</td>'
        f'<td>{_e(_place(location_of(r)) or "—")}</td><td>{_e(_day(date_of(r)) if date_of(r) else "—")}</td><td>{_e(_day(upload_date_of(r)))}</td></tr>'
        for r in recordings)
    return ('<section class="annex"><h2>Annex: Recordings included</h2><table><tr><th>Ref</th><th>File</th><th>Location</th>'
            f'<th>Interview date</th><th>Uploaded</th></tr>{rows}</table></section>')


def _themes_table(written, total):
    """How often themes were raised (only when the request asks for it)."""
    themes = written.get('themes')
    if not themes:
        return ''
    rows = ''.join(
        f'<tr><td>{_e(t["name"])}</td><td class="n">{t["mentions"]}</td>'
        + (f'<td class="n">{len(t["recordingIds"])} of {total}</td>' if total > 1 else '')
        + f'<td>{_e(t["magnitude"]) or "—"}</td></tr>' for t in themes)
    return ('<p class="caption">Table 2: Themes raised repeatedly</p><table><tr><th>Theme</th><th class="n">Times raised</th>'
            + ('<th class="n">Interviews</th>' if total > 1 else '') + f'<th>Scale described by participants</th></tr>{rows}</table>'
            '<p class="evidence">Times raised: separate answers in which participants speak about the theme, each located '
            'in the transcript; counts are approximate. A count shows how much a theme was discussed, not how many people are affected.</p>')


def _request_note(request, plan, program_name):
    lines = [f'<b>Focus:</b> {_e(request)}']
    if plan:
        lines += [_e(request_plan.describe(plan))] + [_e(line) for line in request_plan.not_applied(plan, program_name)]
    return '<div class="note">' + '<br>'.join(lines) + '</div>'


def _figures_to_check(written):
    """Sentences with a figure that is in no interview and no statistic."""
    unmatched = ((written or {}).get('figures') or {}).get('unmatched') or []
    if not unmatched:
        return ''
    return ('<h2>Figures to check before sharing</h2><p>These sentences contain a figure that could not be found in the '
            'interviews. Please check them against the recordings.</p>' + _list(unmatched[:15]))


def build_html(program, meta, aggregated, written, location_of, date_of, upload_date_of):
    """Full report page. `written` is the writer's output, or None for figures only."""
    refs = Refs(aggregated['recordings'])
    by_label = {refs.labels[r['assessmentId']]: r for r in aggregated['recordings']}
    total = aggregated['overall']['recordingCount']
    name = program.get('name', 'Program')
    focus = meta.get('focus') or ''  # what the person asked for
    plan = (written.get('plan') if written else None) or None
    batch = meta.get('batch')

    def locations_of(ids):
        return list(filter(None, dict.fromkeys(_place(location_of(by_label[i])) for i in ids if i in by_label)))

    def recording_location(label):
        return _place(location_of(by_label[label])) if label in by_label else ''

    places = sum(1 for place in aggregated['locations'] if _place(place))
    places_label = f' · {_plural(places, "location")}' if places else ''

    notes = ''
    if batch:
        failed = batch.get('failedFiles') or []
        notes += (f'<div class="note">Generated automatically after an upload of {batch["expected"]} recording(s) by '
                  f'{_e(batch.get("uploadedBy") or "a team member")}.'
                  + (f' {len(failed)} could not be processed and are not included: {_e(", ".join(failed))}.' if failed else '')
                  + '</div>')
    if focus:
        notes += _request_note(focus, plan, name)
    # Only a report limited to some topics is laid out as a focused one
    focus = request_plan.join_topics(plan['topics']) if plan and plan['mode'] == request_plan.ONLY else ''
    emphasis = request_plan.join_topics(plan['topics']) if plan and plan['mode'] == request_plan.EMPHASIS else ''

    if written:
        report = written['report']
        findings = report['findings']
        body = (
            '<h2>Executive summary</h2>' + _paragraphs(report['executiveSummary'])
            + _method(aggregated, written, upload_date_of, focus, emphasis)
            + '<h2>2. Key findings</h2>'
            + ('' if focus else _sector_chart(aggregated))
            + _findings_chart(findings, total, locations_of, 1 if focus or not aggregated['overall'].get('categories') else 2)
            + _themes_table(written, total)
            + ('' if findings else '<p>The interviews in this report contain no findings on this topic.</p>')
            + ''.join(_finding(i, f, refs, locations_of, total, recording_location) for i, f in enumerate(findings, start=1))
        )
        section = 3
        if report['locationDifferences'] and len(aggregated['locations']) > 1:
            body += f'<h2>{section}. Differences between locations</h2>' + _paragraphs(report['locationDifferences'])
            section += 1
        if focus and report.get('otherUrgentNeeds'):
            body += f'<h2>{section}. Other urgent needs outside this focus</h2>' + _paragraphs(report['otherUrgentNeeds'])
            section += 1
        if report['conclusion']:
            body += f'<h2>{section}. Conclusion</h2>' + _paragraphs(report['conclusion'])
            section += 1
        if report['recommendations']:
            body += f'<h2>{section}. Recommendations</h2>' + _recommendations(report['recommendations'], refs, total)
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
<p class="overline">{'Focused consultation report' if focus else 'Community consultation report'} · v{meta['version']}</p>
<h1>{_e(name)}</h1>
<p class="meta">{_e(meta['scopeLabel'])} · {_plural(total, 'interview')}{places_label} · Generated {_e(meta['generatedAtLabel'])}</p>
{notes}
{body}
{_annex(aggregated['recordings'], refs, location_of, date_of, upload_date_of)}
{_figures_to_check(written)}
</main>
<footer>Personal information was removed before analysis.</footer>
</body></html>"""
