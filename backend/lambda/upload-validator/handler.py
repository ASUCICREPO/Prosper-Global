"""Upload Validator Lambda — POST /upload (presigned S3 URL), POST /pipeline/start and
GET /status/{assessmentId}.

Every recording belongs to a program and records the signed-in Cognito user who
uploaded it (audit trail).
"""

import json
import os
import re
import uuid
from datetime import datetime, timedelta, timezone

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from common import (
    PROGRAM_SK,
    clean_text,
    create_response,
    ensure_program,
    error_response,
    get_caller,
    get_program,
    get_source_ip,
    get_user_agent,
    is_preflight,
    log_error,
    log_info,
    now_iso,
    parse_json_body,
    recording_view,
)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
PROGRAMS_TABLE = os.environ.get('PROGRAMS_TABLE', '')
STATE_MACHINE_ARN = os.environ.get('STATE_MACHINE_ARN', '')

s3_client = boto3.client('s3', config=Config(signature_version='s3v4', s3={'addressing_style': 'virtual'}))
dynamodb = boto3.resource('dynamodb')
sfn_client = boto3.client('stepfunctions')

PRESIGNED_URL_EXPIRY = 3600
BATCH_ID_PATTERN = re.compile(r'[A-Za-z0-9-]{8,64}')
ASSESSMENT_ID_PATTERN = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
MAX_FILE_NAME_LENGTH = 255
# Field interviews run several hours; 500 MB covers a long high-bitrate recording with headroom.
MAX_UPLOAD_SIZE_BYTES = 500 * 1024 * 1024


def lambda_handler(event, context):
    """Route: OPTIONS → preflight, GET → status, POST /pipeline/start → start, POST → upload."""
    log_info('Request received', http_method=event.get('httpMethod'), resource=event.get('resource'))
    if is_preflight(event):
        return create_response(200, {}, event)
    if event.get('httpMethod') == 'GET':
        return _handle_get_status(event)
    if event.get('resource') == '/pipeline/start':
        return _handle_start_pipeline(event)
    return _handle_upload(event)


def _execution_arn(assessment_id):
    return f"{STATE_MACHINE_ARN.replace(':stateMachine:', ':execution:')}:{assessment_id}"


def _handle_start_pipeline(event):
    """Start processing one uploaded recording.

    Decision: execution name = recording ID | idempotent — a retried request (e.g. after a
      dropped connection) returns the existing execution instead of starting a duplicate
      pipeline for the same recording.
    """
    try:
        if not get_caller(event).get('sub'):
            return error_response(401, 'Sign in to start processing', event)
        body = parse_json_body(event)
        assessment_id = str(body.get('assessmentId', ''))
        if not ASSESSMENT_ID_PATTERN.fullmatch(assessment_id):
            return error_response(400, 'Invalid assessmentId', event)
        item = dynamodb.Table(ASSESSMENTS_TABLE).get_item(Key={'assessmentId': assessment_id}).get('Item')
        if not item:
            return error_response(404, 'Recording not found', event)
        # Only start when the audio actually arrived (the browser may have lost the upload)
        try:
            head = s3_client.head_object(Bucket=BUCKET_NAME, Key=item.get('s3Key', ''))
        except ClientError as err:
            if err.response.get('Error', {}).get('Code') in ('404', 'NoSuchKey', 'NotFound'):
                return error_response(409, "The audio file didn't finish uploading. Upload it again.", event)
            raise
        # The presigned PUT URL has no built-in size limit; reject an oversized upload here,
        # before it enters the pipeline, and remove the file so it isn't left in raw/.
        if head.get('ContentLength', 0) > MAX_UPLOAD_SIZE_BYTES:
            s3_client.delete_object(Bucket=BUCKET_NAME, Key=item.get('s3Key', ''))
            limit_mb = MAX_UPLOAD_SIZE_BYTES // (1024 * 1024)
            return error_response(400, f'File exceeds the {limit_mb} MB upload limit', event)
        try:
            result = sfn_client.start_execution(
                stateMachineArn=STATE_MACHINE_ARN,
                name=assessment_id,
                input=json.dumps({'assessmentId': assessment_id}),
            )
            log_info('Pipeline started', assessmentId=assessment_id)
            return create_response(200, {'executionArn': result['executionArn'], 'startDate': result['startDate'].isoformat()}, event)
        except sfn_client.exceptions.ExecutionAlreadyExists:
            log_info('Pipeline already started', assessmentId=assessment_id)
            return create_response(200, {'executionArn': _execution_arn(assessment_id), 'alreadyStarted': True}, event)
    except ValueError as e:
        return error_response(400, str(e), event)
    except Exception as e:
        log_error('Pipeline start failed', error=str(e))
        return error_response(500, 'Internal server error', event)


def _handle_get_status(event):
    try:
        assessment_id = (event.get('pathParameters') or {}).get('assessmentId', '')
        if not assessment_id:
            return error_response(400, 'Missing assessmentId', event)
        item = dynamodb.Table(ASSESSMENTS_TABLE).get_item(Key={'assessmentId': assessment_id}).get('Item')
        if not item:
            return error_response(404, 'Recording not found', event)
        return create_response(200, recording_view(item), event)
    except Exception as e:
        log_error('Status query failed', error=str(e))
        return error_response(500, 'Internal server error', event)


# The furthest-ahead time zone is UTC+14: "today" for any uploader is never later than this
MAX_UTC_OFFSET = timedelta(hours=14)


def _interview_date_problem(value):
    """Optional YYYY-MM-DD interview date; never in the future."""
    if not value:
        return None
    try:
        day = datetime.strptime(value, '%Y-%m-%d').date()
    except ValueError:
        return 'Interview date must be in YYYY-MM-DD format'
    if day > (datetime.now(timezone.utc) + MAX_UTC_OFFSET).date():
        return 'Interview date cannot be in the future'
    return None


def _validation_error(body):
    file_name = body.get('fileName', '')
    content_type = body.get('contentType', '')
    metadata = body.get('metadata', {})
    if not isinstance(file_name, str) or not file_name.strip() or any(c in file_name for c in ('/', '\\', '\x00')):
        return 'Provide a valid file name'
    if len(file_name.strip()) > MAX_FILE_NAME_LENGTH:
        return f'File name must be {MAX_FILE_NAME_LENGTH} characters or fewer'
    if not isinstance(content_type, str) or not content_type.startswith('audio/'):
        return 'Only audio files can be uploaded'
    if not isinstance(metadata, dict):
        return 'metadata must be an object'
    if not clean_text(body.get('programName'), 120) and not clean_text(body.get('programId'), 100):
        return 'programName is required'
    if problem := _interview_date_problem(clean_text(metadata.get('date'), 20)):
        return problem
    batch_id = body.get('batchId', '')
    if batch_id and (not isinstance(batch_id, str) or not BATCH_ID_PATTERN.fullmatch(batch_id)):
        return 'batchId must be 8-64 letters, digits or dashes'
    return None


def _duplicate_exists(assessments_table, program_id, file_name):
    """Whether a recording with this exact file name already exists in this program
    (byProgram GSI, scoped to one partition — cheap at this product's scale)."""
    kwargs = {
        'IndexName': 'byProgram',
        'KeyConditionExpression': 'programId = :p',
        'FilterExpression': 'fileName = :f',
        'ExpressionAttributeValues': {':p': program_id, ':f': file_name},
    }
    while True:
        response = assessments_table.query(**kwargs)
        if response.get('Items'):
            return True
        if not response.get('LastEvaluatedKey'):
            return False
        kwargs['ExclusiveStartKey'] = response['LastEvaluatedKey']


def _handle_upload(event):
    """Create the recording under its program and return a presigned S3 PUT URL."""
    try:
        # Decision: Uploader identity comes from the Cognito ID token (API Gateway authorizer
        #   claims), never from the request body | the audit trail can't be spoofed by typing
        #   another person's name.
        caller = get_caller(event)
        if not caller['sub']:
            return error_response(401, 'Sign in to upload recordings', event)

        body = parse_json_body(event)
        problem = _validation_error(body)
        if problem:
            return error_response(400, problem, event)

        metadata = body.get('metadata', {})
        file_name = body['fileName'].strip()
        programs_table = dynamodb.Table(PROGRAMS_TABLE)
        program_name = clean_text(body.get('programName'), 120)
        if program_name:
            # Decision: Program is a tag typed at upload | the first upload with a new
            #   name creates the program; the same name always maps to the same program.
            program_id = ensure_program(programs_table, program_name, caller['name'])
        else:
            program_id = clean_text(body.get('programId'), 100)
            if not get_program(programs_table, program_id):
                return error_response(404, 'Program not found', event)

        assessments_table = dynamodb.Table(ASSESSMENTS_TABLE)
        if _duplicate_exists(assessments_table, program_id, file_name):
            return error_response(409, f"A file named '{file_name}' was already uploaded to this program.", event)

        content_type = body['contentType']
        assessment_id = str(uuid.uuid4())
        s3_key = f'raw/{assessment_id}/{file_name}'

        upload_url = s3_client.generate_presigned_url(
            'put_object',
            Params={'Bucket': BUCKET_NAME, 'Key': s3_key, 'ContentType': content_type},
            ExpiresIn=PRESIGNED_URL_EXPIRY,
        )

        # Decision: Location is optional and set once per upload batch | when it's blank
        #   the extractor detects one location per recording from the interview itself.
        location = clean_text(metadata.get('location'), 200)
        assessments_table.put_item(Item={
            'assessmentId': assessment_id,
            'programId': program_id,
            # Recordings uploaded together share a batch → one report version per batch
            'batchId': clean_text(body.get('batchId'), 64),
            'status': 'uploaded',
            'fileName': file_name,
            'contentType': content_type,
            's3Key': s3_key,
            'location': location,
            'language': clean_text(metadata.get('language'), 20),
            'date': clean_text(metadata.get('date'), 20),
            'notes': clean_text(metadata.get('notes'), 2000),
            # Audit trail: the signed-in Cognito user, and from where
            'uploadedBy': caller['name'],
            'uploadedByEmail': caller['email'],
            'uploadedBySub': caller['sub'],
            'uploadSourceIp': get_source_ip(event),
            'uploadUserAgent': get_user_agent(event),
            'createdAt': now_iso(),
        })

        # Remember a typed location on the program so it shows up in filters and suggestions
        if location:
            programs_table.update_item(
                Key={'programId': program_id, 'sk': PROGRAM_SK},
                UpdateExpression='ADD locations :loc SET updatedAt = :t',
                ExpressionAttributeValues={':loc': {location}, ':t': now_iso()},
            )

        log_info('Presigned URL generated', assessmentId=assessment_id, programId=program_id, s3Key=s3_key)
        return create_response(200, {
            'assessmentId': assessment_id,
            'programId': program_id,
            'uploadUrl': upload_url,
            's3Key': s3_key,
        }, event)
    except ValueError as e:
        return error_response(400, str(e), event)
    except Exception as e:
        log_error('Upload validation failed', error=str(e))
        return error_response(500, 'Internal server error', event)
