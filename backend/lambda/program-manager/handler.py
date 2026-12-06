"""Program Manager Lambda — programs and their recordings.

Programs are created implicitly by the first upload tagged with a new program name
(see upload-validator / common.ensure_program).

Routes:
  GET  /programs                              list programs (with recording counts)
  GET  /programs/{programId}                  program + its recordings
  GET  /recordings/{recordingId}/transcript   redacted transcript (for verification)
  GET  /recordings/{recordingId}/analysis     per-recording needs, summary, redaction counts (read-only)
"""

import os

import boto3

from common import (
    PROCESSED_STATUSES,
    PROGRAM_SK,
    create_response,
    error_response,
    get_program,
    is_preflight,
    log_error,
    log_info,
    query_program_recordings,
    read_s3_json,
    read_s3_text,
    recording_view,
)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
PROGRAMS_TABLE = os.environ.get('PROGRAMS_TABLE', '')

s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')


def program_view(item: dict, recordings: list[dict] | None = None) -> dict:
    """Public JSON shape of a program. Locations = declared + any used by recordings."""
    locations = set(item.get('locations') or [])
    view = {
        'id': item['programId'],
        'name': item.get('name', ''),
        'description': item.get('description', ''),
        'createdBy': item.get('createdBy', ''),
        'createdAt': item.get('createdAt', ''),
        'updatedAt': item.get('updatedAt', ''),
    }
    if recordings is not None:
        locations |= {r['location'] for r in recordings if r.get('location')}
        statuses = [r['status'] for r in recordings]
        view['recordingCount'] = len(recordings)
        view['processedCount'] = sum(s in PROCESSED_STATUSES for s in statuses)
        view['failedCount'] = statuses.count('failed')
        view['processingCount'] = view['recordingCount'] - view['processedCount'] - view['failedCount']
        view['reportedCount'] = statuses.count('reported')  # included in an All report
        view['lastUploadAt'] = max((r.get('createdAt', '') for r in recordings), default='')
        days = sorted(r['recordingDate'] for r in recordings if r.get('recordingDate'))
        view['firstRecordingDate'] = days[0] if days else ''
        view['lastRecordingDate'] = days[-1] if days else ''
        view['languages'] = sorted({r['language'] for r in recordings if r.get('language')})
    view['locations'] = sorted(locations, key=str.lower)
    return view


def _scan_all_recordings(assessments_table):
    """Every recording, grouped by programId.

    Decision: one Scan instead of one Query per program | listing programs previously ran
      a byProgram Query for every program, which gets slower as programs grow. A single
      Scan of the (much smaller) assessments table reads the same data once, regardless
      of how many programs there are.
    """
    by_program = {}
    kwargs = {}
    while True:
        response = assessments_table.scan(**kwargs)
        for item in response.get('Items', []):
            by_program.setdefault(item.get('programId', ''), []).append(item)
        if not response.get('LastEvaluatedKey'):
            return by_program
        kwargs['ExclusiveStartKey'] = response['LastEvaluatedKey']


def _list_programs(event):
    programs_table = dynamodb.Table(PROGRAMS_TABLE)
    assessments_table = dynamodb.Table(ASSESSMENTS_TABLE)
    kwargs = {
        'FilterExpression': 'sk = :sk',
        'ExpressionAttributeValues': {':sk': PROGRAM_SK},
    }
    items = []
    while True:
        response = programs_table.scan(**kwargs)
        items.extend(response.get('Items', []))
        if not response.get('LastEvaluatedKey'):
            break
        kwargs['ExclusiveStartKey'] = response['LastEvaluatedKey']

    recordings_by_program = _scan_all_recordings(assessments_table)
    programs = [
        program_view(item, [recording_view(r) for r in recordings_by_program.get(item['programId'], [])])
        for item in items
    ]
    programs.sort(key=lambda p: p.get('lastUploadAt') or p['createdAt'], reverse=True)
    return create_response(200, {'programs': programs}, event)


def _get_program(event, program_id):
    item = get_program(dynamodb.Table(PROGRAMS_TABLE), program_id)
    if not item:
        return error_response(404, 'Program not found', event)
    recordings = [recording_view(r) for r in query_program_recordings(dynamodb.Table(ASSESSMENTS_TABLE), program_id)]
    recordings.sort(key=lambda r: r['createdAt'], reverse=True)
    return create_response(200, {**program_view(item, recordings), 'recordings': recordings}, event)


def _get_transcript(event, recording_id):
    item = dynamodb.Table(ASSESSMENTS_TABLE).get_item(Key={'assessmentId': recording_id}).get('Item')
    if not item:
        return error_response(404, 'Recording not found', event)
    try:
        text = read_s3_text(s3_client, BUCKET_NAME, f'clean/{recording_id}/redacted.txt')
    except s3_client.exceptions.NoSuchKey:
        return error_response(404, 'Redacted transcript not available yet', event)
    return create_response(200, {
        'recordingId': recording_id,
        'fileName': item.get('fileName', ''),
        'transcript': text,
    }, event)


def _str_list(value, limit=20):
    return [str(v) for v in value[:limit] if isinstance(v, (str, int, float))] if isinstance(value, list) else []


def analysis_view(item: dict, extracted: dict | None) -> dict:
    """Per-recording analysis (read-only view of the extractor output + redaction counts)."""
    extracted = extracted if isinstance(extracted, dict) else {}
    needs = []
    for need in extracted.get('needs') or []:
        if isinstance(need, dict):
            needs.append({
                'category': str(need.get('category') or 'other'),
                'severity': str(need.get('severity') or 'low'),
                'description': str(need.get('description') or ''),
                'affectedPopulation': str(need.get('affectedPopulation') or ''),
                'quote': str(need.get('quote') or ''),
            })
    demographics = extracted.get('demographics') if isinstance(extracted.get('demographics'), dict) else {}
    counts = item.get('redactionCounts') if isinstance(item.get('redactionCounts'), dict) else {}
    return {
        'recordingId': item.get('assessmentId', ''),
        'available': bool(extracted),
        'summary': str(extracted.get('summary') or ''),
        'locationMentioned': str(extracted.get('location') or ''),
        'needs': needs,
        'urgentIssues': _str_list(extracted.get('urgentIssues')),
        'recommendations': _str_list(extracted.get('recommendations')),
        'keyQuotes': _str_list(extracted.get('keyQuotes')),
        'demographics': {k: v for k, v in demographics.items() if isinstance(v, (int, float))},
        'redaction': {
            'total': item.get('piiCount'),
            'checks': {k: int(v) for k, v in counts.items()},
        },
    }


def _get_analysis(event, recording_id):
    item = dynamodb.Table(ASSESSMENTS_TABLE).get_item(Key={'assessmentId': recording_id}).get('Item')
    if not item:
        return error_response(404, 'Recording not found', event)
    try:
        extracted = read_s3_json(s3_client, BUCKET_NAME, f'clean/{recording_id}/extracted.json')
    except s3_client.exceptions.NoSuchKey:
        extracted = None  # not extracted yet (or expired after the 90-day retention)
    return create_response(200, analysis_view(item, extracted), event)


def lambda_handler(event, context):
    if is_preflight(event):
        return create_response(200, {}, event)

    method = event.get('httpMethod')
    resource = event.get('resource', '')
    params = event.get('pathParameters') or {}
    log_info('Request received', method=method, resource=resource)

    try:
        if resource == '/programs' and method == 'GET':
            return _list_programs(event)
        if resource == '/programs/{programId}' and method == 'GET':
            return _get_program(event, params.get('programId', ''))
        if resource == '/recordings/{recordingId}/transcript' and method == 'GET':
            return _get_transcript(event, params.get('recordingId', ''))
        if resource == '/recordings/{recordingId}/analysis' and method == 'GET':
            return _get_analysis(event, params.get('recordingId', ''))
        return error_response(404, 'Route not found', event)
    except ValueError as e:
        return error_response(400, str(e), event)
    except Exception as e:
        log_error('Program request failed', resource=resource, error=str(e))
        return error_response(500, 'Internal server error', event)
