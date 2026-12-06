"""Shared helpers for ACoRN Lambda handlers.

Packaged as a Lambda layer (see api-stack.ts `CommonLayer`). At runtime the layer
puts this file on the import path, so handlers do `from common import ...`.

Scope: small, behaviour-identical helpers that were previously copy-pasted across
handlers — structured logging, CORS/HTTP responses, assessmentId extraction, S3
text/JSON I/O, assessment status updates and the Claude (Bedrock Converse) call.

Helpers that touch AWS take the client/table as an argument instead of creating
their own, so each handler keeps its own module-level clients (one per container,
and easy to replace with mocks in tests).
"""

import decimal
import json
import logging
import os
import re
from datetime import datetime, timezone

from botocore.config import Config

_ALLOWED_ORIGINS = [
    o.strip() for o in os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000').split(',') if o.strip()
]

ALLOWED_HEADERS = 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token'
DEFAULT_ALLOWED_METHODS = 'OPTIONS,POST,GET'

# Bedrock client settings: long replies need more than the default 60 s read timeout, and
# adaptive retries absorb throttling when calls run in parallel.
BEDROCK_CONFIG = Config(retries={'max_attempts': 8, 'mode': 'adaptive'}, read_timeout=300, connect_timeout=10)

# No default here: the Claude model id has a single source of truth — `claudeModelId` in
# backend/lib/api-stack.ts — passed to every function that calls Claude as CLAUDE_MODEL_ID.


# ─── Logging ────────────────────────────────────────────────────────────────

def get_logger() -> logging.Logger:
    """Root logger at INFO (Lambda attaches its own handler to the root logger)."""
    logger = logging.getLogger()
    logger.setLevel(logging.INFO)
    return logger


_logger = get_logger()


def log(level: str, message: str, **fields) -> None:
    """Emit one structured JSON log line: {"message": ..., **fields}."""
    getattr(_logger, level)(json.dumps({'message': message, **fields}, default=str))


def log_info(message: str, **fields) -> None:
    log('info', message, **fields)


def log_warning(message: str, **fields) -> None:
    log('warning', message, **fields)


def log_error(message: str, **fields) -> None:
    log('error', message, **fields)


# ─── HTTP responses (API Gateway handlers only) ────────────────────────────

class DecimalEncoder(json.JSONEncoder):
    """Render DynamoDB Decimals as JSON numbers (int when integral)."""

    def default(self, o):
        if isinstance(o, decimal.Decimal):
            return int(o) if o % 1 == 0 else float(o)
        return super().default(o)


def get_cors_origin(event: dict | None) -> str:
    """Echo the request Origin when it is allowed (never '*'); else the first allowed origin."""
    headers = ((event or {}).get('headers')) or {}
    origin = headers.get('origin') or headers.get('Origin') or ''
    if origin in _ALLOWED_ORIGINS:
        return origin
    return _ALLOWED_ORIGINS[0] if _ALLOWED_ORIGINS else 'http://localhost:3000'


def cors_headers(event: dict | None = None, allowed_methods: str = DEFAULT_ALLOWED_METHODS) -> dict:
    return {
        'Access-Control-Allow-Origin': get_cors_origin(event),
        'Access-Control-Allow-Headers': ALLOWED_HEADERS,
        'Access-Control-Allow-Methods': allowed_methods,
        'Vary': 'Origin',
    }


def create_response(status_code: int, body, event: dict | None = None, content_type: str = 'application/json') -> dict:
    """API Gateway proxy response with CORS headers.

    `body` is JSON-encoded when content_type is JSON; otherwise sent as-is (e.g. HTML).
    """
    is_json = content_type == 'application/json'
    return {
        'statusCode': status_code,
        'headers': {'Content-Type': content_type, **cors_headers(event)},
        'body': json.dumps(body, cls=DecimalEncoder) if is_json else body,
    }


def error_response(status_code: int, message: str, event: dict | None = None) -> dict:
    return create_response(status_code, {'message': message}, event)


def is_preflight(event: dict) -> bool:
    return (event or {}).get('httpMethod') == 'OPTIONS'


# ─── Event parsing ──────────────────────────────────────────────────────────

def extract_assessment_id(event: dict) -> str | None:
    """assessmentId from a Step Functions payload or an API Gateway body (string or dict)."""
    if not event:
        return None
    if event.get('assessmentId'):
        return event['assessmentId']

    body = event.get('body')
    if isinstance(body, str):
        try:
            body = json.loads(body)
        except (json.JSONDecodeError, TypeError):
            return None
    if isinstance(body, dict):
        return body.get('assessmentId') or None
    return None


def require_assessment_id(event: dict) -> str:
    """Like extract_assessment_id, but raises ValueError when missing (fails the pipeline step)."""
    assessment_id = extract_assessment_id(event)
    if not assessment_id:
        log_error('Missing assessmentId in event', event_keys=list((event or {}).keys()))
        raise ValueError('Missing assessmentId')
    return assessment_id


# ─── Time ───────────────────────────────────────────────────────────────────

def now_iso() -> str:
    """Current UTC time, ISO 8601."""
    return datetime.now(timezone.utc).isoformat()


# ─── S3 ─────────────────────────────────────────────────────────────────────

def read_s3_text(s3_client, bucket: str, key: str) -> str:
    return s3_client.get_object(Bucket=bucket, Key=key)['Body'].read().decode('utf-8')


def read_s3_json(s3_client, bucket: str, key: str):
    return json.loads(read_s3_text(s3_client, bucket, key))


def write_s3_text(s3_client, bucket: str, key: str, text: str, content_type: str = 'text/plain') -> None:
    s3_client.put_object(Bucket=bucket, Key=key, Body=text.encode('utf-8'), ContentType=content_type)


def write_s3_json(s3_client, bucket: str, key: str, data) -> None:
    write_s3_text(s3_client, bucket, key, json.dumps(data, indent=2, cls=DecimalEncoder), 'application/json')


# ─── DynamoDB ───────────────────────────────────────────────────────────────

def set_assessment_status(table, assessment_id: str, status: str, **fields) -> None:
    """SET status (and any extra attributes) on an assessment record."""
    names = {'#s': 'status'}
    values = {':s': status}
    sets = ['#s = :s']
    for i, (attr, value) in enumerate(fields.items()):
        names[f'#a{i}'] = attr
        values[f':v{i}'] = value
        sets.append(f'#a{i} = :v{i}')
    table.update_item(
        Key={'assessmentId': assessment_id},
        UpdateExpression='SET ' + ', '.join(sets),
        ExpressionAttributeNames=names,
        ExpressionAttributeValues=values,
    )


# ─── Recording pipeline stages ──────────────────────────────────────────────

# Per-recording stages shown in the UI. Reports are program-level; the final
# "Report" stage means "included in the program report".
STAGE_NAMES = ['Upload', 'Transcribe', 'Translate', 'Redact', 'Extract', 'Report']

# Overall status -> index of the last completed stage
STATUS_TO_STAGE_INDEX = {
    'uploaded': 0, 'transcribing': 0, 'transcribed': 1, 'translated': 2,
    'redacted': 3, 'extracted': 4, 'aggregated': 4, 'reported': 5,
}


def derive_stages(status: str, failed_after_status: str | None = None) -> list[dict]:
    """Per-stage progress from a recording's overall status.

    Stages up to the last completed one are 'complete'; the next one is 'in-progress'
    while running, or 'failed' if the pipeline failed there. 'reported' = all complete.
    """
    is_failed = status == 'failed'
    effective = (failed_after_status or 'uploaded') if is_failed else status
    last_done = STATUS_TO_STAGE_INDEX.get(effective, 0)
    stages = []
    for i, name in enumerate(STAGE_NAMES):
        if i <= last_done:
            state = 'complete'
        elif i == last_done + 1:
            state = 'failed' if is_failed else 'in-progress'
        else:
            state = 'pending'
        stages.append({'name': name, 'status': state})
    return stages


PROCESSED_STATUSES = frozenset({'extracted', 'aggregated', 'reported'})
UNKNOWN_LOCATION = 'Unknown location'


MAX_LOCATION_CHARS = 80
_HEDGE = re.compile(r'\b(?:likely|probably|possibly|presumably|perhaps|maybe)\b(?:\s+in\b)?', re.IGNORECASE)
_VAGUE = re.compile(r'\b(?:unspecified|undisclosed|unknown|unnamed|not specified|not stated|not mentioned)\b', re.IGNORECASE)


def clean_location(raw):
    """Keep only place names: 'Near Uribia, La Guajira, Colombia'. Drops parenthetical
    descriptions, hedging words and vague parts ('Unspecified settlement…'); '' if nothing is left."""
    text = raw if isinstance(raw, str) else ''
    text = re.sub(r'\([^)]*\)', '', text)
    text = _HEDGE.sub('', text)
    parts = [' '.join(p.split()) for p in text.split(',')]
    parts = [p.strip(' .;:-') for p in parts if p.strip(' .;:-') and not _VAGUE.search(p)]
    return ', '.join(parts)[:MAX_LOCATION_CHARS].strip(' ,')


def recording_location(item: dict) -> str:
    """One location per recording: the batch location typed at upload, else the one
    Claude detected from the interview, else 'Unknown location' once processed."""
    location = (item.get('location') or item.get('extractedLocation') or '').strip()
    if location:
        return location
    return UNKNOWN_LOCATION if item.get('status') in PROCESSED_STATUSES else ''


def recording_date(item: dict) -> str:
    """YYYY-MM-DD shown as the recording's date: interview date, else upload date."""
    return (item.get('date') or item.get('createdAt') or '')[:10]


def upload_date(item: dict) -> str:
    """YYYY-MM-DD the file was uploaded — what report date filters use (client decision)."""
    return (item.get('createdAt') or '')[:10]


def recording_view(item: dict) -> dict:
    """Public JSON shape of a recording (assessments-table item)."""
    status = item.get('status', 'uploaded')
    return {
        'id': item.get('assessmentId', ''),
        'programId': item.get('programId', ''),
        'batchId': item.get('batchId', ''),
        'status': status,
        'fileName': item.get('fileName', ''),
        'location': recording_location(item),
        'recordingDate': recording_date(item),
        'uploadDate': upload_date(item),
        'language': item.get('language') or item.get('detectedLanguage', ''),
        'transcriptionConfidence': item.get('transcriptionConfidence'),
        'transcriptionEngine': item.get('transcriptionEngine', ''),
        'uploadedBy': item.get('uploadedBy', ''),
        'uploadedByEmail': item.get('uploadedByEmail', ''),
        'notes': item.get('notes', ''),
        'interviewDate': item.get('date', ''),
        'createdAt': item.get('createdAt', ''),
        'stages': derive_stages(status, item.get('failedAfterStatus')),
        'reportId': item.get('reportId', ''),
        'reportedAt': item.get('reportedAt', ''),
        'failedAt': item.get('failedAt', ''),
        'failureReason': item.get('failureDetail') or item.get('failedError', ''),
        'needCount': item.get('needCount'),
        'maxSeverity': item.get('maxSeverity', ''),
    }


# ─── Programs ───────────────────────────────────────────────────────────────

PROGRAM_SK = 'PROGRAM'
REPORT_SK_PREFIX = 'REPORT#'
BATCH_SK_PREFIX = 'BATCH#'


def get_program(programs_table, program_id: str) -> dict | None:
    return programs_table.get_item(Key={'programId': program_id, 'sk': PROGRAM_SK}).get('Item')


def program_id_for_name(name: str) -> str:
    """Stable program id derived from its name, so a program works like a tag.

    "Eastern Region 2026", "eastern region 2026" and "Eastern-Region 2026 " all map to
    prg-eastern-region-2026. Unicode letters are kept so non-Latin names work too.
    """
    slug = re.sub(r'[^\w]+', '-', name.strip().lower()).strip('-_')
    if not slug:
        raise ValueError('Program name must contain letters or numbers')
    return f'prg-{slug[:80]}'


def ensure_program(programs_table, name: str, created_by: str = '') -> str:
    """Return the id of the program with this name, creating it on first use (race-safe)."""
    program_id = program_id_for_name(name)
    now = now_iso()
    try:
        programs_table.put_item(
            Item={
                'programId': program_id,
                'sk': PROGRAM_SK,
                'name': name.strip(),
                'createdBy': created_by,
                'createdAt': now,
                'updatedAt': now,
            },
            ConditionExpression='attribute_not_exists(programId)',
        )
        log_info('Program created from upload tag', programId=program_id, name=name.strip())
    except programs_table.meta.client.exceptions.ConditionalCheckFailedException:
        pass  # already exists — the tag refers to the existing program
    return program_id


def query_program_recordings(assessments_table, program_id: str) -> list[dict]:
    """All recordings in a program (byProgram GSI), oldest first."""
    items = []
    kwargs = {
        'IndexName': 'byProgram',
        'KeyConditionExpression': 'programId = :p',
        'ExpressionAttributeValues': {':p': program_id},
    }
    while True:
        response = assessments_table.query(**kwargs)
        items.extend(response.get('Items', []))
        if not response.get('LastEvaluatedKey'):
            return items
        kwargs['ExclusiveStartKey'] = response['LastEvaluatedKey']


def get_caller(event: dict) -> dict:
    """Signed-in user from the API Gateway Cognito authorizer (ID-token claims).

    Returns {'sub', 'email', 'name'}; empty strings when the request was not
    authorised by Cognito (e.g. Step Functions or local tests). `name` falls back
    to the email, then the Cognito username, so it is always presentable.
    """
    claims = ((((event or {}).get('requestContext') or {}).get('authorizer') or {}).get('claims')) or {}
    email = claims.get('email', '')
    username = claims.get('cognito:username', '')
    return {
        'sub': claims.get('sub', ''),
        'email': email,
        'name': (claims.get('name') or email or username or '').strip()[:100],
    }


def get_source_ip(event: dict) -> str:
    return (((event or {}).get('requestContext') or {}).get('identity') or {}).get('sourceIp', '')


def get_user_agent(event: dict) -> str:
    headers = (event or {}).get('headers') or {}
    return (headers.get('User-Agent') or headers.get('user-agent') or '')[:300]


def parse_json_body(event: dict) -> dict:
    """Request body as a dict; raises ValueError on invalid JSON."""
    body = (event or {}).get('body') or {}
    if isinstance(body, str):
        try:
            body = json.loads(body)
        except json.JSONDecodeError as exc:
            raise ValueError('Request body must be valid JSON') from exc
    if not isinstance(body, dict):
        raise ValueError('Request body must be a JSON object')
    return body


def clean_text(value, max_length: int) -> str:
    """Trimmed string limited to max_length ('' for non-strings)."""
    return value.strip()[:max_length] if isinstance(value, str) else ''


# ─── Bedrock (Claude) ───────────────────────────────────────────────────────

def converse_text(bedrock_client, model_id: str, prompt: str, max_tokens: int = 4096, temperature: float = 0) -> str:
    """Single-turn Claude call via the Bedrock Converse API; returns the text reply."""
    response = bedrock_client.converse(
        modelId=model_id,
        messages=[{'role': 'user', 'content': [{'text': prompt}]}],
        inferenceConfig={'maxTokens': max_tokens, 'temperature': temperature},
    )
    usage = response.get('usage') or {}
    # Token use per request, so context-window use can be read straight from the logs
    log_info('Claude usage', model=model_id, inputTokens=usage.get('inputTokens'),
             outputTokens=usage.get('outputTokens'), maxTokens=max_tokens, stopReason=response.get('stopReason'))
    if response.get('stopReason') == 'max_tokens':
        # A cut-off reply is unusable JSON; say so plainly so callers can retry with more room
        raise ReplyTooLongError(f'Claude reply was cut off at {max_tokens} tokens')
    return response['output']['message']['content'][0]['text']


class ReplyTooLongError(ValueError):
    """The model reached max_tokens before finishing its reply."""


# An object, or an array of objects/arrays/nothing — not "[PII-PERSON-1]" or "[1]" in prose
_JSON_START = re.compile(r'\{\s*["}]|\[\s*[\[{\]]')


def parse_model_json(text: str):
    """Parse JSON from a model reply, tolerating ```json fences and prose around it.

    Decision: accept explained replies | on long inputs Claude sometimes explains itself
      before the JSON; rejecting those replies silently lost whole redaction checks.
    """
    cleaned = re.sub(r'^```[a-zA-Z]*|```$', '', text.strip()).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError as err:
        first_error = err
    decoder = json.JSONDecoder()
    best, best_length, position = None, 0, 0
    while match := _JSON_START.search(text, position):
        try:
            value, end = decoder.raw_decode(text, match.start())
        except json.JSONDecodeError:
            position = match.start() + 1
            continue
        if end - match.start() > best_length:
            best, best_length = value, end - match.start()
        position = end
    if not best_length:
        raise first_error
    return best


MAX_REPLY_TOKENS = 32_000  # retry ceiling for a cut-off reply


def converse_json(bedrock_client, model_id: str, prompt: str, max_tokens: int = 4096, ceiling: int = MAX_REPLY_TOKENS):
    """One Claude request returning parsed JSON. A malformed reply is retried once; a reply
    cut off at the token limit is retried once with twice the room."""
    for attempt in (1, 2):
        try:
            return parse_model_json(converse_text(bedrock_client, model_id, prompt, max_tokens=max_tokens))
        except ReplyTooLongError:
            if attempt == 2:
                raise
            log_warning('Claude reply was cut off; retrying with more room', maxTokens=max_tokens)
            max_tokens = min(max_tokens * 2, ceiling)
        except ValueError:  # includes json.JSONDecodeError
            if attempt == 2:
                raise
            log_warning('Claude returned invalid JSON; retrying')
            # Replies are near-deterministic (temperature 0): the same prompt would fail the same way
            prompt += '\n\nReply with the JSON only: no explanation and no text before or after it.'


def split_text(text: str, max_chars: int) -> list[str]:
    """Split text into pieces of at most max_chars, at a line, sentence or word break.
    ''.join(pieces) == text: nothing is dropped or repeated."""
    pieces, start = [], 0
    while len(text) - start > max_chars:
        window = text[start:start + max_chars]
        cut = window.rfind('\n') + 1
        if cut < max_chars // 2:
            cut = max(window.rfind(mark) + len(mark) if mark in window else 0 for mark in ('. ', '? ', '! '))
        if cut < max_chars // 2:
            cut = window.rfind(' ') + 1
        cut = cut or max_chars
        pieces.append(window[:cut])
        start += cut
    if text[start:] or not pieces:
        pieces.append(text[start:])
    return pieces
