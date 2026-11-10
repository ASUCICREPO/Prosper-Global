"""Report Generator Lambda — consolidated, versioned program reports.

A report covers every processed recording in a program (scope "program" = All), or
only those matching filters (scope "filtered": locations and/or a date range on the
interview date, falling back to the upload date). Each generation is a new version of
its scope; earlier versions are kept.

Automatic reports: recordings uploaded together form a batch. When the LAST recording
of a batch finishes (processed or failed), one All-scope report version is generated,
so uploading 10 files gives one new version, not 10.

Modes:
  Step Functions {assessmentId, outcome: 'processed'|'failed'} — count the recording
      as finished in its batch; generate the batch report when the batch is complete
  POST /programs/{programId}/batches/{batchId}/complete  {recordingCount} — the browser
      closes a batch after uploading (how many pipelines it started)
  POST /programs/{programId}/reports            generate {locations?, dateFrom?, dateTo?}
  GET  /programs/{programId}/reports            list versions
  GET  /programs/{programId}/reports/{reportId} report HTML
  GET  /reports                                  all program reports (?programId=)

Decision: Aggregation runs inside report generation (no separate aggregator step) | a
  report is always built from the program's current recordings, so regeneration and
  filters need no extra pipeline state.
Decision: Batch completion is counted in DynamoDB (expected vs finished, conditional
  claim) | works with the browser closed, and exactly one finisher generates the report
  even when recordings complete at the same time.
"""

import hashlib
import html
import os
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timezone

import boto3
from botocore.exceptions import ClientError

from common import (
    BATCH_SK_PREFIX,
    PROCESSED_STATUSES,
    PROGRAM_SK,
    REPORT_SK_PREFIX,
    clean_text,
    create_response,
    error_response,
    get_caller,
    get_program,
    is_preflight,
    log_error,
    log_info,
    log_warning,
    now_iso,
    parse_json_body,
    query_program_recordings,
    read_s3_json,
    read_s3_text,
    recording_date,
    recording_location,
    set_assessment_status,
    write_s3_text,
)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
PROGRAMS_TABLE = os.environ.get('PROGRAMS_TABLE', '')

s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')

SEVERITIES = ('critical', 'high', 'medium', 'low')
DEMOGRAPHIC_KEYS = (
    ('totalMentioned', 'People mentioned'), ('children', 'Children'), ('women', 'Women'),
    ('elderly', 'Elderly'), ('disabled', 'People with disabilities'),
)
SEVERITY_COLORS = {'critical': '#dc2626', 'high': '#f97316', 'medium': '#ca8a04', 'low': '#16a34a'}
MAX_QUOTES_PER_LOCATION = 6


# ─── Aggregation ────────────────────────────────────────────────────────────

class NoRecordingsError(Exception):
    """No processed recordings match the requested scope."""


_recording_location = recording_location


def _load_extracted(recordings):
    """[(recording, extracted_json)] for recordings whose extraction output exists."""
    loaded = []
    for rec in recordings:
        try:
            loaded.append((rec, read_s3_json(s3_client, BUCKET_NAME, f"work/{rec['assessmentId']}/extracted.json")))
        except Exception as err:
            log_warning('Extracted data unavailable', assessmentId=rec.get('assessmentId'), error=str(err))
    return loaded


def _summarise(entries):
    """Aggregate a list of (recording, extracted) pairs."""
    categories = Counter()
    severities = Counter()
    demographics = Counter()
    quotes, urgent, recommendations = [], [], []
    for _, data in entries:
        for need in data.get('needs', []):
            categories[need.get('category', 'other')] += 1
            severities[need.get('severity', 'low')] += 1
        for key, _label in DEMOGRAPHIC_KEYS:
            value = (data.get('demographics') or {}).get(key, 0)
            if isinstance(value, (int, float)):
                demographics[key] += int(value)
        quotes.extend(data.get('keyQuotes', []))
        urgent.extend(data.get('urgentIssues', []))
        recommendations.extend(data.get('recommendations', []))
    return {
        'recordingCount': len(entries),
        'categories': categories.most_common(),
        'severities': {s: severities.get(s, 0) for s in SEVERITIES},
        'demographics': {k: demographics.get(k, 0) for k, _ in DEMOGRAPHIC_KEYS},
        'urgentIssues': list(dict.fromkeys(urgent)),
        'recommendations': list(dict.fromkeys(recommendations)),
        'keyQuotes': quotes[:MAX_QUOTES_PER_LOCATION],
        'totalNeeds': sum(categories.values()),
    }


def _aggregate(recordings):
    entries = _load_extracted(recordings)
    if not entries:
        raise NoRecordingsError('No processed recordings to report on yet')
    by_location = defaultdict(list)
    for rec, data in entries:
        by_location[_recording_location(rec)].append((rec, data))
    return {
        'overall': _summarise(entries),
        'locations': {loc: _summarise(items) for loc, items in sorted(by_location.items(), key=lambda kv: kv[0].lower())},
        'recordings': [rec for rec, _ in entries],
    }


# ─── HTML ───────────────────────────────────────────────────────────────────

def _e(value):
    return html.escape(str(value), quote=True)


def _pill(text, bg, fg='#fff'):
    return (f'<span style="display:inline-block;padding:3px 10px;margin:3px;border-radius:999px;'
            f'background:{bg};color:{fg};font-size:12px;font-weight:600;">{_e(text)}</span>')


def _list(items, empty='None reported.'):
    if not items:
        return f'<p style="color:#94a3b8;font-size:13px;margin:4px 0;">{empty}</p>'
    return '<ul style="margin:4px 0;padding-left:20px;">' + ''.join(
        f'<li style="font-size:13px;color:#334155;margin:3px 0;">{_e(i)}</li>' for i in items) + '</ul>'


def _section(title, body):
    return (f'<div style="margin-top:16px;"><h3 style="margin:0 0 6px;font-size:14px;color:#475569;">'
            f'{_e(title)}</h3>{body}</div>')


def _summary_block(summary):
    needs = ''.join(_pill(f'{cat} ({n})', '#e0e7ff', '#3730a3') for cat, n in summary['categories']) or _list([])
    severity = ''.join(_pill(f'{s.title()} ({n})', SEVERITY_COLORS[s]) for s, n in summary['severities'].items() if n) or _list([])
    demo_rows = ''.join(
        f'<tr><td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;font-size:13px;">{_e(label)}</td>'
        f'<td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;font-size:13px;text-align:right;">'
        f'{summary["demographics"][key]}</td></tr>'
        for key, label in DEMOGRAPHIC_KEYS)
    quotes = ''.join(
        f'<blockquote style="margin:6px 0;padding:8px 14px;border-left:3px solid #6366f1;background:#f8fafc;'
        f'font-style:italic;color:#475569;font-size:13px;">&ldquo;{_e(q)}&rdquo;</blockquote>'
        for q in summary['keyQuotes']) or _list([], 'No quotes available.')
    return (
        _section('Identified needs', needs)
        + _section('Severity', severity)
        + _section('Urgent issues', _list(summary['urgentIssues']))
        + _section('Recommendations', _list(summary['recommendations']))
        + _section('Demographics mentioned', f'<table style="width:100%;border-collapse:collapse;">{demo_rows}</table>')
        + _section('Key quotes', quotes)
    )


def _card(inner):
    return ('<div style="background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px 24px;'
            f'margin:16px 0;box-shadow:0 1px 2px rgba(0,0,0,0.05);">{inner}</div>')


def _stat(value, label):
    return ('<div style="flex:1;min-width:150px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;'
            f'padding:16px;text-align:center;"><div style="font-size:28px;font-weight:700;color:#4f46e5;">{_e(value)}</div>'
            f'<div style="font-size:13px;color:#64748b;margin-top:2px;">{_e(label)}</div></div>')


def _build_html(program, meta, aggregated):
    overall = aggregated['overall']
    scope_label = meta['scopeLabel']
    batch_note = ''
    if meta.get('batch'):
        batch = meta['batch']
        failed = batch.get('failedFiles') or []
        failed_text = (f' {len(failed)} could not be processed and are not included: {", ".join(sorted(failed))}.'
                       if failed else '')
        batch_note = (f'<p style="margin:12px 0 0;padding:10px 14px;border-radius:8px;background:#eef2ff;color:#3730a3;'
                      f'font-size:13px;">Generated automatically after an upload of {batch["expected"]} '
                      f'recording(s) by {_e(batch.get("uploadedBy") or "a team member")}.{_e(failed_text)}</p>')
    stats = (_stat(overall['recordingCount'], 'Recordings')
             + _stat(len(aggregated['locations']), 'Locations')
             + _stat(overall['totalNeeds'], 'Needs identified')
             + _stat(overall['severities']['critical'], 'Critical needs'))

    location_cards = ''.join(
        _card(f'<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">'
              f'<h2 style="margin:0;font-size:18px;color:#0f172a;">{_e(loc)}</h2>'
              f'{_pill(f"{s["recordingCount"]} recording(s)", "#dbeafe", "#1e40af")}</div>{_summary_block(s)}')
        for loc, s in aggregated['locations'].items())

    recording_rows = ''.join(
        f'<tr><td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;font-size:12px;">{_e(r.get("fileName", ""))}</td>'
        f'<td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;font-size:12px;">{_e(_recording_location(r))}</td>'
        f'<td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;font-size:12px;">{_e(r.get("uploadedBy", "") or "-")}</td>'
        f'<td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;font-size:12px;">{_e(recording_date(r))}</td></tr>'
        for r in aggregated['recordings'])

    overview = (_card('<h2 style="margin:0;font-size:18px;color:#0f172a;">Program overview</h2>'
                      + _summary_block(overall)) if len(aggregated['locations']) > 1 else '')

    th = 'style="padding:6px 10px;text-align:left;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;"'
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{_e(program.get('name', 'Program'))} — Needs Report v{meta['version']}</title></head>
<body style="margin:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1e293b;">
<header style="background:linear-gradient(135deg,#1e40af,#6366f1);color:#fff;padding:28px 24px;text-align:center;">
  <p style="margin:0 0 4px;font-size:13px;opacity:.85;letter-spacing:.04em;text-transform:uppercase;">ACoRN Humanitarian Needs Report</p>
  <h1 style="margin:0 0 6px;font-size:26px;">{_e(program.get('name', 'Program'))}</h1>
  <p style="margin:0;font-size:14px;opacity:.9;">{_e(scope_label)} · Version {meta['version']} · Generated {_e(meta['generatedAtLabel'])}</p>
</header>
<main style="max-width:960px;margin:0 auto;padding:20px 24px;">
  <div style="display:flex;gap:12px;flex-wrap:wrap;">{stats}</div>
  {batch_note}
  {overview}
  {location_cards}
  {_card(f'<h2 style="margin:0 0 8px;font-size:16px;color:#0f172a;">Recordings included</h2>'
         f'<table style="width:100%;border-collapse:collapse;"><tr><th {th}>File</th><th {th}>Location</th>'
         f'<th {th}>Uploaded by</th><th {th}>Date</th></tr>{recording_rows}</table>')}
</main>
<footer style="text-align:center;padding:20px;color:#94a3b8;font-size:12px;border-top:1px solid #e2e8f0;">
  Report {_e(meta['reportId'])} · {meta['trigger']} · Personal information was removed before analysis.
</footer></body></html>"""


# ─── Filters ────────────────────────────────────────────────────────────────

ALL_SCOPE_KEY = 'program'
MAX_FILTER_LOCATIONS = 50


def _parse_date(value, field):
    value = clean_text(value, 10)
    if not value:
        return ''
    try:
        datetime.strptime(value, '%Y-%m-%d')
    except ValueError:
        raise ValueError(f'{field} must be a date in YYYY-MM-DD format')
    return value


def parse_filters(raw):
    """Normalise {locations?, dateFrom?, dateTo?} (legacy {location}) into a filter dict."""
    raw = raw if isinstance(raw, dict) else {}
    locations = raw.get('locations')
    if locations is None and raw.get('location'):
        locations = [raw.get('location')]
    if locations is not None and not isinstance(locations, list):
        raise ValueError('locations must be a list')
    unique = {}
    for loc in locations or []:
        text = clean_text(loc, 200)
        if text:
            unique.setdefault(text.lower(), text)
    if len(unique) > MAX_FILTER_LOCATIONS:
        raise ValueError(f'Choose at most {MAX_FILTER_LOCATIONS} locations')
    date_from = _parse_date(raw.get('dateFrom'), 'dateFrom')
    date_to = _parse_date(raw.get('dateTo'), 'dateTo')
    if date_from and date_to and date_from > date_to:
        raise ValueError('dateFrom must be on or before dateTo')
    return {'locations': sorted(unique.values(), key=str.lower), 'dateFrom': date_from, 'dateTo': date_to}


def is_all_scope(filters):
    return not (filters['locations'] or filters['dateFrom'] or filters['dateTo'])


def scope_key(filters):
    """Version counter key: the same filters always continue the same version sequence."""
    if is_all_scope(filters):
        return ALL_SCOPE_KEY
    canonical = '|'.join([','.join(l.lower() for l in filters['locations']), filters['dateFrom'], filters['dateTo']])
    return 'f:' + hashlib.sha256(canonical.encode('utf-8')).hexdigest()[:20]


def _format_day(value):
    return datetime.strptime(value, '%Y-%m-%d').strftime('%d %b %Y')


def scope_label(filters):
    """'All locations', 'Kampala, Gulu', 'All locations · 01 Jan 2026 – 31 Mar 2026'…"""
    parts = [', '.join(filters['locations']) if filters['locations'] else 'All locations']
    date_from, date_to = filters['dateFrom'], filters['dateTo']
    if date_from and date_to:
        parts.append(f'{_format_day(date_from)} – {_format_day(date_to)}')
    elif date_from:
        parts.append(f'From {_format_day(date_from)}')
    elif date_to:
        parts.append(f'Until {_format_day(date_to)}')
    return ' · '.join(parts)


def matches_filters(recording, filters):
    if filters['locations']:
        wanted = {l.lower() for l in filters['locations']}
        if recording_location(recording).lower() not in wanted:
            return False
    day = recording_date(recording)
    if filters['dateFrom'] and (not day or day < filters['dateFrom']):
        return False
    if filters['dateTo'] and (not day or day > filters['dateTo']):
        return False
    return True


# ─── Generation ─────────────────────────────────────────────────────────────

def _next_version(programs_table, program_id, key):
    """Atomically increment the per-scope version counter on the program item."""
    response = programs_table.update_item(
        Key={'programId': program_id, 'sk': PROGRAM_SK},
        UpdateExpression='ADD #v :one',
        ExpressionAttributeNames={'#v': f'reportVersion#{key}'},
        ExpressionAttributeValues={':one': 1},
        ReturnValues='UPDATED_NEW',
    )
    return int(response['Attributes'][f'reportVersion#{key}'])


def generate_report(program_id, filters=None, generated_by='', trigger='manual', batch=None):
    """Build, store and register a new report version. Returns its metadata."""
    filters = filters or parse_filters({})
    programs_table = dynamodb.Table(PROGRAMS_TABLE)
    assessments_table = dynamodb.Table(ASSESSMENTS_TABLE)
    program = get_program(programs_table, program_id)
    if not program:
        raise LookupError('Program not found')

    recordings = [r for r in query_program_recordings(assessments_table, program_id)
                  if r.get('status') in PROCESSED_STATUSES and matches_filters(r, filters)]
    if not recordings:
        raise NoRecordingsError('No processed recordings match these filters')
    aggregated = _aggregate(recordings)

    all_scope = is_all_scope(filters)
    key = scope_key(filters)
    now = datetime.now(timezone.utc)
    report_id = f'{now.strftime("%Y%m%d%H%M%S")}-{uuid.uuid4().hex[:6]}'
    meta = {
        'reportId': report_id,
        'version': _next_version(programs_table, program_id, key),
        'scopeLabel': scope_label(filters),
        'trigger': trigger,
        'generatedAtLabel': now.strftime('%Y-%m-%d %H:%M UTC'),
        'batch': batch,
    }

    report_key = f'reports/{program_id}/{report_id}.html'
    body = _build_html(program, meta, aggregated)
    write_s3_text(s3_client, BUCKET_NAME, report_key, body, 'text/html')

    item = {
        'programId': program_id,
        'sk': f'{REPORT_SK_PREFIX}{report_id}',
        'reportId': report_id,
        'programName': program.get('name', ''),
        'version': meta['version'],
        'scope': 'program' if all_scope else 'filtered',
        'scopeKey': key,
        'scopeLabel': meta['scopeLabel'],
        'filters': filters,
        'trigger': trigger,
        'generatedBy': generated_by,
        'generatedAt': now_iso(),
        'recordingCount': len(aggregated['recordings']),
        'recordingIds': [r['assessmentId'] for r in aggregated['recordings']],
        'locations': list(aggregated['locations'].keys()),
        'totalNeeds': aggregated['overall']['totalNeeds'],
        'criticalNeeds': aggregated['overall']['severities']['critical'],
        's3Key': report_key,
        'size': len(body.encode('utf-8')),
    }
    if batch:
        item['batchId'] = batch['batchId']
        item['batchRecordingCount'] = int(batch['expected'])
        item['batchFailedFiles'] = sorted(batch.get('failedFiles') or [])
        item['batchUploadedBy'] = batch.get('uploadedBy', '')
    programs_table.put_item(Item=item)

    # The first All-scope report that includes a recording completes its pipeline view
    if all_scope:
        reported_at = now_iso()
        for rec in aggregated['recordings']:
            if rec.get('status') != 'reported':
                try:
                    set_assessment_status(assessments_table, rec['assessmentId'], 'reported', reportId=report_id, reportedAt=reported_at)
                except Exception as err:
                    log_warning('Failed to mark recording reported', assessmentId=rec['assessmentId'], error=str(err))

    log_info('Report generated', programId=program_id, reportId=report_id, version=meta['version'],
             scopeKey=key, recordingCount=item['recordingCount'], trigger=trigger,
             batchId=(batch or {}).get('batchId', ''))
    return report_view(item)


def report_view(item):
    filters = item.get('filters')
    if not isinstance(filters, dict):
        # Reports made before filters existed: whole program, or a single location
        legacy_location = item.get('location', '') if item.get('scope') == 'location' else ''
        filters = {'locations': [legacy_location] if legacy_location else [], 'dateFrom': '', 'dateTo': ''}
    filters = {
        'locations': list(filters.get('locations') or []),
        'dateFrom': filters.get('dateFrom', ''),
        'dateTo': filters.get('dateTo', ''),
    }
    all_scope = is_all_scope(filters)
    view = {
        'id': item['reportId'],
        'programId': item['programId'],
        'programName': item.get('programName', ''),
        'version': int(item.get('version', 0)),
        'scope': 'program' if all_scope else 'filtered',
        'scopeKey': item.get('scopeKey') or (ALL_SCOPE_KEY if all_scope else f'loc:{filters["locations"][0].lower()}'),
        'scopeLabel': item.get('scopeLabel') or scope_label(filters),
        'filters': filters,
        'trigger': item.get('trigger', ''),
        'generatedBy': item.get('generatedBy', ''),
        'generatedAt': item.get('generatedAt', ''),
        'recordingCount': int(item.get('recordingCount', 0)),
        'locations': list(item.get('locations', [])),
        'totalNeeds': int(item.get('totalNeeds', 0)),
        'criticalNeeds': int(item.get('criticalNeeds', 0)),
        'size': int(item.get('size', 0)),
    }
    if item.get('batchId'):
        view['batch'] = {
            'id': item['batchId'],
            'recordingCount': int(item.get('batchRecordingCount', 0)),
            'failedFiles': list(item.get('batchFailedFiles') or []),
            'uploadedBy': item.get('batchUploadedBy', ''),
        }
    return view


# ─── Upload batches ─────────────────────────────────────────────────────────

def _batch_key(program_id, batch_id):
    return {'programId': program_id, 'sk': f'{BATCH_SK_PREFIX}{batch_id}'}


def _is_conditional_failure(err):
    return isinstance(err, ClientError) and err.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException'


def complete_batch(program_id, batch_id, expected, uploaded_by):
    """Called by the browser once every file in the upload has been sent: fixes how many
    recordings the batch waits for. Idempotent — the first call wins."""
    table = dynamodb.Table(PROGRAMS_TABLE)
    try:
        table.update_item(
            Key=_batch_key(program_id, batch_id),
            UpdateExpression='SET expected = :n, uploadedBy = :u, closedAt = :t, finished = if_not_exists(finished, :zero)',
            ConditionExpression='attribute_not_exists(expected)',
            ExpressionAttributeValues={':n': expected, ':u': uploaded_by, ':t': now_iso(), ':zero': 0},
        )
    except ClientError as err:
        if not _is_conditional_failure(err):
            raise
        log_info('Batch already closed', programId=program_id, batchId=batch_id)
    return _generate_if_batch_complete(program_id, batch_id)


def record_batch_finish(recording, outcome):
    """Count a recording as finished in its batch (once, even if Step Functions retries)."""
    program_id, batch_id = recording.get('programId'), recording.get('batchId')
    try:
        dynamodb.Table(ASSESSMENTS_TABLE).update_item(
            Key={'assessmentId': recording['assessmentId']},
            UpdateExpression='SET batchFinishedAt = :t, batchOutcome = :o',
            ConditionExpression='attribute_not_exists(batchFinishedAt)',
            ExpressionAttributeValues={':t': now_iso(), ':o': outcome},
        )
    except ClientError as err:
        if not _is_conditional_failure(err):
            raise
        log_info('Recording already counted in its batch', assessmentId=recording['assessmentId'])
        return _generate_if_batch_complete(program_id, batch_id)

    update = 'ADD finished :one'
    values = {':one': 1}
    if outcome == 'failed':
        update += ', failedFiles :f'
        values[':f'] = {recording.get('fileName') or recording['assessmentId']}
    dynamodb.Table(PROGRAMS_TABLE).update_item(
        Key=_batch_key(program_id, batch_id), UpdateExpression=update, ExpressionAttributeValues=values)
    return _generate_if_batch_complete(program_id, batch_id)


def _generate_if_batch_complete(program_id, batch_id):
    """Exactly one caller claims a complete batch and generates its All-scope report."""
    table = dynamodb.Table(PROGRAMS_TABLE)
    try:
        batch = table.update_item(
            Key=_batch_key(program_id, batch_id),
            UpdateExpression='SET claimedAt = :t',
            ConditionExpression='attribute_exists(expected) AND attribute_not_exists(claimedAt) AND finished >= expected',
            ExpressionAttributeValues={':t': now_iso()},
            ReturnValues='ALL_NEW',
        )['Attributes']
    except ClientError as err:
        if not _is_conditional_failure(err):
            raise
        return {'batchId': batch_id, 'reportId': None, 'waiting': True}

    batch_info = {
        'batchId': batch_id,
        'expected': int(batch.get('expected', 0)),
        'failedFiles': sorted(batch.get('failedFiles') or []),
        'uploadedBy': batch.get('uploadedBy', ''),
    }
    try:
        report = generate_report(program_id, generated_by='Automatic', trigger='auto', batch=batch_info)
    except NoRecordingsError:
        log_warning('Batch finished with nothing processed; no report', programId=program_id, batchId=batch_id)
        table.update_item(Key=_batch_key(program_id, batch_id), UpdateExpression='SET reportSkipped = :t',
                          ExpressionAttributeValues={':t': True})
        return {'batchId': batch_id, 'reportId': None, 'skipped': True}
    except Exception:
        # Release the claim so a retry can generate the report
        table.update_item(Key=_batch_key(program_id, batch_id), UpdateExpression='REMOVE claimedAt')
        raise
    table.update_item(Key=_batch_key(program_id, batch_id), UpdateExpression='SET reportId = :r',
                      ExpressionAttributeValues={':r': report['id']})
    return {'batchId': batch_id, 'reportId': report['id'], 'version': report['version']}


# ─── API handlers ───────────────────────────────────────────────────────────

def _query_reports(program_id):
    table = dynamodb.Table(PROGRAMS_TABLE)
    kwargs = {
        'KeyConditionExpression': 'programId = :p AND begins_with(sk, :r)',
        'ExpressionAttributeValues': {':p': program_id, ':r': REPORT_SK_PREFIX},
        'ScanIndexForward': False,
    }
    items = []
    while True:
        response = table.query(**kwargs)
        items.extend(response.get('Items', []))
        if not response.get('LastEvaluatedKey'):
            return items
        kwargs['ExclusiveStartKey'] = response['LastEvaluatedKey']


def _scan_reports():
    table = dynamodb.Table(PROGRAMS_TABLE)
    kwargs = {'FilterExpression': 'begins_with(sk, :r)', 'ExpressionAttributeValues': {':r': REPORT_SK_PREFIX}}
    items = []
    while True:
        response = table.scan(**kwargs)
        items.extend(response.get('Items', []))
        if not response.get('LastEvaluatedKey'):
            return items
        kwargs['ExclusiveStartKey'] = response['LastEvaluatedKey']


def _sorted_reports(items):
    return sorted((report_view(i) for i in items), key=lambda r: r['generatedAt'], reverse=True)


def _get_report_html(event, program_id, report_id):
    item = dynamodb.Table(PROGRAMS_TABLE).get_item(
        Key={'programId': program_id, 'sk': f'{REPORT_SK_PREFIX}{report_id}'}).get('Item')
    if not item:
        return error_response(404, 'Report not found', event)
    return create_response(200, read_s3_text(s3_client, BUCKET_NAME, item['s3Key']), event, content_type='text/html')


def _handle_api(event):
    method = event.get('httpMethod')
    resource = event.get('resource', '')
    params = event.get('pathParameters') or {}
    query = event.get('queryStringParameters') or {}
    program_id = params.get('programId', '')

    if resource == '/programs/{programId}/reports' and method == 'POST':
        filters = parse_filters(parse_json_body(event))
        try:
            report = generate_report(program_id, filters, generated_by=get_caller(event)['name'], trigger='manual')
        except LookupError as e:
            return error_response(404, str(e), event)
        except NoRecordingsError as e:
            return error_response(409, str(e), event)
        return create_response(201, report, event)

    if resource == '/programs/{programId}/batches/{batchId}/complete' and method == 'POST':
        body = parse_json_body(event)
        expected = body.get('recordingCount')
        if not isinstance(expected, int) or isinstance(expected, bool) or not 0 < expected <= 500:
            return error_response(400, 'recordingCount must be a number between 1 and 500', event)
        if not get_program(dynamodb.Table(PROGRAMS_TABLE), program_id):
            return error_response(404, 'Program not found', event)
        result = complete_batch(program_id, clean_text(params.get('batchId'), 64), expected, get_caller(event)['name'])
        return create_response(200, result, event)

    if resource == '/programs/{programId}/reports' and method == 'GET':
        return create_response(200, {'reports': _sorted_reports(_query_reports(program_id))}, event)

    if resource == '/programs/{programId}/reports/{reportId}' and method == 'GET':
        return _get_report_html(event, program_id, params.get('reportId', ''))

    if resource == '/reports' and method == 'GET':
        items = _scan_reports()
        filter_program = clean_text(query.get('programId'), 100)
        if filter_program:
            items = [i for i in items if i.get('programId') == filter_program]
        return create_response(200, {'reports': _sorted_reports(items)}, event)

    return error_response(404, 'Route not found', event)


def _handle_pipeline(event):
    """A recording finished (processed, or failed): count it in its upload batch."""
    recording_id = event.get('assessmentId', '')
    outcome = 'failed' if event.get('outcome') == 'failed' else 'processed'
    item = dynamodb.Table(ASSESSMENTS_TABLE).get_item(Key={'assessmentId': recording_id}).get('Item') or {}
    program_id = item.get('programId')
    if not program_id:
        log_warning('Recording has no program; skipping report', assessmentId=recording_id)
        return {'assessmentId': recording_id, 'reportId': None, 'skipped': True}

    if item.get('batchId'):
        result = record_batch_finish(item, outcome)
    elif outcome == 'processed':
        # Uploaded before batches existed: report right away, as before
        report = generate_report(program_id, generated_by='Automatic', trigger='auto')
        result = {'reportId': report['id'], 'version': report['version']}
    else:
        result = {'reportId': None}
    log_info('Recording finished', assessmentId=recording_id, outcome=outcome, programId=program_id, **result)
    return {'assessmentId': recording_id, 'programId': program_id, **result}


def lambda_handler(event, context):
    is_api = bool(event.get('httpMethod'))
    try:
        if is_preflight(event):
            return create_response(200, {}, event)
        return _handle_api(event) if is_api else _handle_pipeline(event)
    except ValueError as e:
        if is_api:
            return error_response(400, str(e), event)
        raise
    except Exception as e:
        log_error('Report generator failed', error=str(e))
        if is_api:
            return error_response(500, 'Internal server error', event)
        raise  # Step Functions catches it (MarkAssessmentFailed)
