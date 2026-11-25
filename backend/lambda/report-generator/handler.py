"""Report Generator Lambda — consolidated, versioned program reports written by Claude.

A report covers every processed recording in a program (scope "program" = All), or
only those matching filters and/or a focus prompt (scope "filtered": locations, an
upload-date range, "Focus on…"). Each generation is a new version of its scope;
earlier versions are kept.

Generation is asynchronous: the request creates the version with status 'generating'
and returns at once; this function then invokes itself ({mode: buildReport}) to write
it (writer.py: map → merge → write, with verified quotes) and render it (render.py).
If Claude is unavailable the version is still produced from the figures alone.

Automatic reports: recordings uploaded together form a batch. When the LAST recording
of a batch finishes (processed or failed), one All-scope report version is generated,
so uploading 10 files gives one new version, not 10.

Modes:
  Step Functions {assessmentId, outcome: 'processed'|'failed'} — count the recording
      as finished in its batch; generate the batch report when the batch is complete
  POST /programs/{programId}/batches/{batchId}/complete  {recordingCount} — the browser
      closes a batch after uploading (how many pipelines it started)
  POST /programs/{programId}/reports            generate {locations?, dateFrom?, dateTo?, focus?} → 202
  POST /programs/{programId}/reports/{reportId}/retry  rebuild a failed version in place
  {mode: 'buildReport', programId, reportId}     (async self-invocation) write + render one version
  GET  /programs/{programId}/reports            list versions
  GET  /programs/{programId}/reports/{reportId} report HTML (?format=md: editable Markdown)
  GET  /reports                                  all program reports (?programId=)

Decision: async generation | writing 100+ interviews takes minutes; API Gateway allows 29s.
Decision: Aggregation runs inside report generation (no separate aggregator step) | a
  report is always built from the program's current recordings, so regeneration and
  filters need no extra pipeline state.
Decision: Batch completion is counted in DynamoDB (expected vs finished, conditional
  claim) | works with the browser closed, and exactly one finisher generates the report
  even when recordings complete at the same time.
"""

import hashlib
import json
import os
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timezone

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

import html_to_md
import render
import writer

from common import (
    BATCH_SK_PREFIX,
    DEFAULT_CLAUDE_MODEL_ID,
    PROCESSED_STATUSES,
    PROGRAM_SK,
    REPORT_SK_PREFIX,
    clean_text,
    converse_json,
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
    upload_date,
    recording_location,
    set_assessment_status,
    write_s3_text,
)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
PROGRAMS_TABLE = os.environ.get('PROGRAMS_TABLE', '')
CLAUDE_MODEL_ID = os.environ.get('CLAUDE_MODEL_ID', DEFAULT_CLAUDE_MODEL_ID)

s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')
lambda_client = boto3.client('lambda')
# Adaptive retries absorb Bedrock throttling when location groups run in parallel
bedrock_client = boto3.client('bedrock-runtime', config=Config(
    retries={'max_attempts': 8, 'mode': 'adaptive'}, read_timeout=300, connect_timeout=10))

STATUS_GENERATING, STATUS_READY, STATUS_FAILED = 'generating', 'ready', 'failed'

SEVERITIES = ('critical', 'high', 'medium', 'low')
DEMOGRAPHIC_KEYS = (
    ('totalMentioned', 'People mentioned'), ('children', 'Children'), ('women', 'Women'),
    ('elderly', 'Elderly'), ('disabled', 'People with disabilities'),
)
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
    sector_interviews = Counter()  # interviews raising at least one need in the sector
    sector_critical = Counter()
    severities = Counter()
    demographics = Counter()
    quotes, urgent, recommendations = [], [], []
    for _, data in entries:
        for need in data.get('needs', []):
            categories[need.get('category', 'other')] += 1
            severities[need.get('severity', 'low')] += 1
        sector_critical.update(need.get('category', 'other') for need in data.get('needs', [])
                               if need.get('severity') == 'critical')
        sector_interviews.update({need.get('category', 'other') for need in data.get('needs', [])})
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
        'sectorInterviews': sector_interviews.most_common(),
        'sectorCritical': dict(sector_critical),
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
    # Stable order (location, date, file) — it numbers the recordings R1, R2… in the report
    entries.sort(key=lambda e: (_recording_location(e[0]).lower(), recording_date(e[0]), e[0].get('fileName', '')))
    by_location = defaultdict(list)
    for rec, data in entries:
        by_location[_recording_location(rec)].append((rec, data))
    return {
        'overall': _summarise(entries),
        'locations': {loc: _summarise(items) for loc, items in sorted(by_location.items(), key=lambda kv: kv[0].lower())},
        'recordings': [rec for rec, _ in entries],
        'entries': entries,
    }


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


def is_all_scope(filters, focus=''):
    return not (filters['locations'] or filters['dateFrom'] or filters['dateTo'] or focus)


def scope_key(filters, focus=''):
    """Version counter key: the same filters (and focus) always continue the same version sequence."""
    if is_all_scope(filters, focus):
        return ALL_SCOPE_KEY
    canonical = '|'.join([','.join(l.lower() for l in filters['locations']), filters['dateFrom'], filters['dateTo']])
    if focus:
        canonical += '|focus:' + focus.lower()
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
    day = upload_date(recording)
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


def generate_report(program_id, filters=None, generated_by='', trigger='manual', batch=None, focus=''):
    """Create a new report version (status 'generating') and start writing it in the
    background. Returns its metadata at once. Raises LookupError / NoRecordingsError."""
    filters = filters or parse_filters({})
    focus = writer.clean_focus(focus)
    programs_table = dynamodb.Table(PROGRAMS_TABLE)
    program = get_program(programs_table, program_id)
    if not program:
        raise LookupError('Program not found')

    recordings = [r for r in query_program_recordings(dynamodb.Table(ASSESSMENTS_TABLE), program_id)
                  if r.get('status') in PROCESSED_STATUSES and matches_filters(r, filters)]
    if not recordings:
        raise NoRecordingsError('No processed recordings match these filters')

    key = scope_key(filters, focus)
    report_id = f'{datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")}-{uuid.uuid4().hex[:6]}'
    item = {
        'programId': program_id,
        'sk': f'{REPORT_SK_PREFIX}{report_id}',
        'reportId': report_id,
        'programName': program.get('name', ''),
        'version': _next_version(programs_table, program_id, key),
        'scope': 'program' if is_all_scope(filters, focus) else 'filtered',
        'scopeKey': key,
        'scopeLabel': scope_label(filters),
        'filters': filters,
        'focus': focus,
        'trigger': trigger,
        'generatedBy': generated_by,
        'generatedAt': now_iso(),
        'status': STATUS_GENERATING,
        # The exact recordings are fixed now, so the version is reproducible and traceable
        'recordingIds': [r['assessmentId'] for r in recordings],
        'recordingCount': len(recordings),
        'locations': sorted({recording_location(r) for r in recordings}, key=str.lower),
    }
    if batch:
        item['batchId'] = batch['batchId']
        item['batchRecordingCount'] = int(batch['expected'])
        item['batchFailedFiles'] = sorted(batch.get('failedFiles') or [])
        item['batchUploadedBy'] = batch.get('uploadedBy', '')
    programs_table.put_item(Item=item)

    _start_build(program_id, report_id)
    log_info('Report started', programId=program_id, reportId=report_id, version=item['version'], scopeKey=key,
             recordingCount=item['recordingCount'], trigger=trigger, focus=bool(focus),
             batchId=(batch or {}).get('batchId', ''))
    return report_view(item)


def _call_claude(prompt, max_tokens):
    return converse_json(bedrock_client, CLAUDE_MODEL_ID, prompt, max_tokens)


def _read_transcript(recording_id):
    try:
        return read_s3_text(s3_client, BUCKET_NAME, f'clean/{recording_id}/redacted.txt')
    except Exception as err:
        log_warning('Redacted transcript unavailable; using notes only', assessmentId=recording_id, error=str(err))
        return ''


def _prompt_stats(aggregated):
    def compact(summary):
        return {'recordings': summary['recordingCount'], 'needs': summary['totalNeeds'],
                'interviewsBySector': dict(summary['sectorInterviews']),
                # People counts are left out: they come from single remarks and can't be added up across interviews
                'needsBySeverity': summary['severities'], 'needsBySector': dict(summary['categories'])}
    return {'overall': compact(aggregated['overall']),
            'byLocation': {loc: compact(s) for loc, s in aggregated['locations'].items()}}


def _write_analysis(program, item, aggregated):
    """Claude's written analysis, or None when it cannot be produced (figures-only report)."""
    # Claude sees and cites R1, R2… (the annex numbers), never the recordings' database ids
    labels = render.recording_labels(aggregated['recordings'])
    sources = defaultdict(list)
    for rec, extracted in aggregated['entries']:
        sources[recording_location(rec)].append(writer.interview_source(
            labels[rec['assessmentId']], recording_location(rec), recording_date(rec), extracted,
            _read_transcript(rec['assessmentId'])))
    try:
        return writer.write(_call_claude, program.get('name', 'Program'), item.get('scopeLabel', ''),
                            _prompt_stats(aggregated), dict(sources), item.get('focus', ''))
    except Exception as err:
        log_error('Written analysis failed; producing a figures-only report', reportId=item['reportId'], error=str(err))
        return None


class NotRetryableError(Exception):
    """The version is ready, or is still being written."""


def _start_build(program_id, report_id):
    lambda_client.invoke(
        FunctionName=os.environ.get('AWS_LAMBDA_FUNCTION_NAME', ''),
        InvocationType='Event',
        Payload=json.dumps({'mode': 'buildReport', 'programId': program_id, 'reportId': report_id}).encode('utf-8'),
    )


def retry_report(program_id, report_id, retried_by=''):
    """Rebuild a failed version in place: same version number, recordings, filters and focus.

    Decision: user-triggered retry, not automatic | a person decides after seeing the
      failure; nothing long or costly repeats silently. The conditional update lets only
      one retry start, even if the button is pressed twice.
    """
    programs_table = dynamodb.Table(PROGRAMS_TABLE)
    key = {'programId': program_id, 'sk': f'{REPORT_SK_PREFIX}{report_id}'}
    stale_before = datetime.fromtimestamp(datetime.now(timezone.utc).timestamp() - BUILD_STALE_AFTER_S,
                                          timezone.utc).isoformat()
    try:
        item = programs_table.update_item(
            Key=key,
            UpdateExpression='SET #s = :gen, generatedAt = :t, retriedBy = :by ADD retryCount :one REMOVE #e, completedAt',
            ConditionExpression='attribute_exists(sk) AND (#s = :failed OR (#s = :gen AND generatedAt < :stale))',
            ExpressionAttributeNames={'#s': 'status', '#e': 'error'},
            ExpressionAttributeValues={':gen': STATUS_GENERATING, ':failed': STATUS_FAILED, ':t': now_iso(),
                                       ':by': retried_by, ':one': 1, ':stale': stale_before},
            ReturnValues='ALL_NEW',
        )['Attributes']
    except ClientError as err:
        if not _is_conditional_failure(err):
            raise
        existing = programs_table.get_item(Key=key).get('Item')
        if not existing:
            raise LookupError('Report not found')
        raise NotRetryableError('This report is ready or is already being written.')
    _start_build(program_id, report_id)
    log_info('Report retry started', programId=program_id, reportId=report_id, retryCount=int(item.get('retryCount', 1)))
    return report_view(item)


def build_report(program_id, report_id):
    """Background worker: write, render and store one report version.

    Never raises: a failure marks the version 'failed' (Lambda's async retries would
    otherwise repeat a long, costly build)."""
    programs_table = dynamodb.Table(PROGRAMS_TABLE)
    key = {'programId': program_id, 'sk': f'{REPORT_SK_PREFIX}{report_id}'}
    item = programs_table.get_item(Key=key).get('Item')
    if not item or item.get('status') != STATUS_GENERATING:
        log_info('Report not waiting to be built; skipping', programId=program_id, reportId=report_id)
        return {'reportId': report_id, 'skipped': True}
    try:
        program = get_program(programs_table, program_id) or {'name': item.get('programName', '')}
        wanted = set(item.get('recordingIds') or [])
        recordings = [r for r in query_program_recordings(dynamodb.Table(ASSESSMENTS_TABLE), program_id)
                      if r['assessmentId'] in wanted]
        aggregated = _aggregate(recordings)
        written = _write_analysis(program, item, aggregated)

        generated = datetime.now(timezone.utc)
        meta = {
            'reportId': report_id, 'version': int(item.get('version', 0)), 'scopeLabel': item.get('scopeLabel', ''),
            'trigger': item.get('trigger', ''), 'generatedAtLabel': generated.strftime('%d %b %Y, %H:%M UTC'),
            'focus': item.get('focus', ''),
            'batch': ({'expected': int(item.get('batchRecordingCount', 0)), 'failedFiles': item.get('batchFailedFiles') or [],
                       'uploadedBy': item.get('batchUploadedBy', '')} if item.get('batchId') else None),
        }
        body = render.build_html(program, meta, aggregated, written, recording_location, recording_date, upload_date)
        report_key = f'reports/{program_id}/{report_id}.html'
        write_s3_text(s3_client, BUCKET_NAME, report_key, body, 'text/html')

        programs_table.update_item(
            Key=key,
            UpdateExpression=('SET #s = :s, s3Key = :k, #z = :z, recordingCount = :c, recordingIds = :ids, '
                              '#l = :l, totalNeeds = :n, criticalNeeds = :cr, analysis = :a, completedAt = :t'),
            ExpressionAttributeNames={'#s': 'status', '#z': 'size', '#l': 'locations'},
            ExpressionAttributeValues={
                ':s': STATUS_READY, ':k': report_key, ':z': len(body.encode('utf-8')),
                ':c': len(aggregated['recordings']), ':ids': [r['assessmentId'] for r in aggregated['recordings']],
                ':l': list(aggregated['locations'].keys()), ':n': aggregated['overall']['totalNeeds'],
                ':cr': aggregated['overall']['severities']['critical'],
                ':a': 'written' if written else 'figures', ':t': now_iso()},
        )
    except Exception as err:
        log_error('Report build failed', programId=program_id, reportId=report_id, error=str(err))
        programs_table.update_item(
            Key=key, UpdateExpression='SET #s = :s, #e = :e, completedAt = :t',
            ExpressionAttributeNames={'#s': 'status', '#e': 'error'},
            ExpressionAttributeValues={':s': STATUS_FAILED, ':e': 'The report could not be generated. Try again.',
                                       ':t': now_iso()})
        return {'reportId': report_id, 'status': STATUS_FAILED}

    # The first All-scope report that includes a recording completes its pipeline view
    if item.get('scope') == 'program':
        assessments_table = dynamodb.Table(ASSESSMENTS_TABLE)
        reported_at = now_iso()
        for rec in aggregated['recordings']:
            if rec.get('status') != 'reported':
                try:
                    set_assessment_status(assessments_table, rec['assessmentId'], 'reported',
                                          reportId=report_id, reportedAt=reported_at)
                except Exception as err:
                    log_warning('Failed to mark recording reported', assessmentId=rec['assessmentId'], error=str(err))
    log_info('Report ready', programId=program_id, reportId=report_id, analysis='written' if written else 'figures',
             recordingCount=len(aggregated['recordings']),
             **({'aiRequests': written['requests'], **written['verification'],
                **{f'figures{k.title()}': v if isinstance(v, int) else len(v)
                   for k, v in (written.get('figures') or {}).items()}} if written else {}))
    return {'reportId': report_id, 'status': STATUS_READY}


BUILD_STALE_AFTER_S = 20 * 60  # longer than the 15-minute Lambda limit


def _effective_status(item):
    """A build killed by the Lambda time limit never updates its version; show it as failed."""
    status = item.get('status', STATUS_READY)
    if status == STATUS_GENERATING:
        try:
            started = datetime.fromisoformat(str(item.get('generatedAt', '')).replace('Z', '+00:00'))
            if (datetime.now(timezone.utc) - started).total_seconds() > BUILD_STALE_AFTER_S:
                return STATUS_FAILED
        except ValueError:
            pass
    return status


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
    focus = item.get('focus', '')
    all_scope = is_all_scope(filters, focus)
    view = {
        'id': item['reportId'],
        'programId': item['programId'],
        'programName': item.get('programName', ''),
        'version': int(item.get('version', 0)),
        'scope': 'program' if all_scope else 'filtered',
        'scopeKey': item.get('scopeKey') or (ALL_SCOPE_KEY if all_scope else f'loc:{filters["locations"][0].lower()}'),
        'scopeLabel': item.get('scopeLabel') or scope_label(filters),
        'filters': filters,
        'focus': focus,
        # Versions made before async generation have no status: they are ready
        'status': _effective_status(item),
        # 'legacy' = made before the AI writer existed (not a failure, so no warning badge)
        'analysis': item.get('analysis', 'legacy'),
        'error': item.get('error', '') or ('Generation took too long. Try again.' if _effective_status(item) == STATUS_FAILED
                                           and item.get('status') == STATUS_GENERATING else ''),
        'trigger': item.get('trigger', ''),
        'generatedBy': item.get('generatedBy', ''),
        'generatedAt': item.get('generatedAt', ''),
        'recordingCount': int(item.get('recordingCount', 0)),
        'recordingIds': list(item.get('recordingIds') or []),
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


def _get_report_html(event, program_id, report_id, report_format='html'):
    item = dynamodb.Table(PROGRAMS_TABLE).get_item(
        Key={'programId': program_id, 'sk': f'{REPORT_SK_PREFIX}{report_id}'}).get('Item')
    if not item:
        return error_response(404, 'Report not found', event)
    status = item.get('status', STATUS_READY)
    if status != STATUS_READY:
        message = 'This report is still being written.' if status == STATUS_GENERATING else (item.get('error') or 'This report failed.')
        return error_response(409, message, event)
    # Versions written before Claude was given R1, R2… can name database ids in their sentences
    page = writer.strip_recording_ids(read_s3_text(s3_client, BUCKET_NAME, item['s3Key']))
    if report_format == 'md':
        return create_response(200, html_to_md.convert(page), event, content_type='text/markdown; charset=utf-8')
    return create_response(200, page, event, content_type='text/html')


def _handle_api(event):
    method = event.get('httpMethod')
    resource = event.get('resource', '')
    params = event.get('pathParameters') or {}
    query = event.get('queryStringParameters') or {}
    program_id = params.get('programId', '')

    if resource == '/programs/{programId}/reports' and method == 'POST':
        body = parse_json_body(event)
        filters = parse_filters(body)
        try:
            report = generate_report(program_id, filters, generated_by=get_caller(event)['name'], trigger='manual',
                                     focus=body.get('focus', ''))
        except LookupError as e:
            return error_response(404, str(e), event)
        except NoRecordingsError as e:
            return error_response(409, str(e), event)
        return create_response(202, report, event)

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

    if resource == '/programs/{programId}/reports/{reportId}/retry' and method == 'POST':
        try:
            report = retry_report(program_id, clean_text(params.get('reportId'), 64), get_caller(event)['name'])
        except LookupError as e:
            return error_response(404, str(e), event)
        except NotRetryableError as e:
            return error_response(409, str(e), event)
        return create_response(202, report, event)

    if resource == '/programs/{programId}/reports/{reportId}' and method == 'GET':
        return _get_report_html(event, program_id, params.get('reportId', ''), query.get('format', 'html'))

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
        if event.get('mode') == 'buildReport':
            return build_report(event.get('programId', ''), event.get('reportId', ''))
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
