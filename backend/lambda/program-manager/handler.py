"""Program Manager Lambda — programs and their recordings.

Programs are created implicitly by the first upload tagged with a new program name
(see upload-validator / common.ensure_program).

Routes:
  GET  /programs                              list programs (with recording counts)
  GET  /programs/{programId}                  program + its recordings
  GET  /recordings/{recordingId}/transcript   redacted transcript (for verification)
"""

import os

import boto3

from common import (
    PROGRAM_SK,
    create_response,
    error_response,
    get_program,
    is_preflight,
    log_error,
    log_info,
    query_program_recordings,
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
        view['processedCount'] = sum(s in ('extracted', 'aggregated', 'reported') for s in statuses)
        view['failedCount'] = statuses.count('failed')
        view['processingCount'] = view['recordingCount'] - view['processedCount'] - view['failedCount']
        view['lastUploadAt'] = max((r.get('createdAt', '') for r in recordings), default='')
    view['locations'] = sorted(locations, key=str.lower)
    return view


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

    programs = [
        program_view(item, [recording_view(r) for r in query_program_recordings(assessments_table, item['programId'])])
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
        return error_response(404, 'Route not found', event)
    except ValueError as e:
        return error_response(400, str(e), event)
    except Exception as e:
        log_error('Program request failed', resource=resource, error=str(e))
        return error_response(500, 'Internal server error', event)
