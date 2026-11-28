"""Whisper (SageMaker asynchronous endpoint) — used when Amazon Transcribe fails or its
transcript is unreliable. Optional: if the endpoint is not deployed, `submit` returns None."""

import json
import os
import uuid

from botocore.exceptions import ClientError

from common import log_info, log_warning

ENDPOINT = os.environ.get('WHISPER_ENDPOINT', '')
PREFIX = os.environ.get('WHISPER_PREFIX', 'work/whisper')
MAX_AUDIO_BYTES = 500 * 1024 * 1024

# Whisper language -> the codes used in the rest of the pipeline
LANGUAGES = {'fr': 'fr-FR', 'es': 'es-US', 'sw': 'sw-KE', 'ar': 'ar-AE', 'my': 'my-MM', 'en': 'en-US'}


def _part(boundary, name, value):
    return f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()


def build_request(audio, file_name, language=''):
    """multipart/form-data body the WhisperX container expects, and its content type."""
    boundary = uuid.uuid4().hex
    fields = {'response_format': 'verbose_json', **({'language': language} if language else {})}
    extension = os.path.splitext(file_name)[1].lower()
    safe = 'audio' + (extension if extension.isascii() and extension[1:].isalnum() else '.mp3')
    head = b''.join(_part(boundary, name, value) for name, value in fields.items())
    head += (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{safe}"\r\n'
             'Content-Type: application/octet-stream\r\n\r\n').encode()
    return b''.join((head, audio, f'\r\n--{boundary}--\r\n'.encode())), f'multipart/form-data; boundary={boundary}'


def submit(s3_client, sagemaker_client, bucket, assessment_id, audio_key, language=''):
    """Send the recording to Whisper. Returns {'output', 'failure'} S3 keys, or None if Whisper is unavailable."""
    if not ENDPOINT:
        return None
    try:
        obj = s3_client.get_object(Bucket=bucket, Key=audio_key)
        if int(obj.get('ContentLength') or 0) > MAX_AUDIO_BYTES:
            log_warning('Recording is too large for Whisper', assessmentId=assessment_id)
            return None
        body, content_type = build_request(obj['Body'].read(), audio_key, language.split('-')[0].lower())
        input_key = f'{PREFIX}/input/{assessment_id}'
        s3_client.put_object(Bucket=bucket, Key=input_key, Body=body, ContentType=content_type)
        reply = sagemaker_client.invoke_endpoint_async(
            EndpointName=ENDPOINT, InputLocation=f's3://{bucket}/{input_key}', ContentType=content_type,
            InferenceId=f'{assessment_id}-{uuid.uuid4().hex[:8]}', RequestTTLSeconds=7200, InvocationTimeoutSeconds=3600)
    except ClientError as err:
        log_warning('Whisper is unavailable', assessmentId=assessment_id, error=err.response.get('Error', {}).get('Code', ''))
        return None
    log_info('Sent to Whisper', assessmentId=assessment_id)
    return {'output': reply['OutputLocation'].split('/', 3)[3], 'failure': reply.get('FailureLocation', '///').split('/', 3)[3]}


def _read(s3_client, bucket, key):
    """Object text, or None if it isn't there yet (a missing key is a 403 without list permission)."""
    if not key:
        return None
    try:
        return s3_client.get_object(Bucket=bucket, Key=key)['Body'].read().decode('utf-8')
    except ClientError as err:
        if err.response.get('Error', {}).get('Code') in ('NoSuchKey', '404', 'AccessDenied', '403'):
            return None
        raise


def result(s3_client, bucket, output_key, failure_key):
    """(reply, problem): (None, '') while Whisper is still working."""
    text = _read(s3_client, bucket, output_key)
    if text is not None:
        try:
            reply = json.loads(text)
        except ValueError:
            reply = None
        return (reply, '') if isinstance(reply, dict) else (None, 'Whisper returned an unreadable reply')
    failure = _read(s3_client, bucket, failure_key)
    if failure is not None:
        log_warning('Whisper failed', error=failure[:300])
        return None, 'Whisper could not process the audio'
    return None, ''


def speaker_turns(transcript_data):
    """[(start, end, 'spk_0')] from an Amazon Transcribe result: who spoke when doesn't depend on
    understanding the words, so it is usable even when the transcript is not."""
    turns = []
    for segment in ((transcript_data or {}).get('results', {}).get('speaker_labels') or {}).get('segments') or []:
        try:
            turns.append((float(segment['start_time']), float(segment['end_time']), str(segment['speaker_label'])))
        except (KeyError, TypeError, ValueError):
            continue
    return turns


def _speaker(segment, turns):
    """The speaker with the most time inside this segment."""
    start, end, spoken = float(segment.get('start') or 0), float(segment.get('end') or 0), {}
    for turn_start, turn_end, label in turns:
        overlap = min(end, turn_end) - max(start, turn_start)
        if overlap > 0:
            spoken[label] = spoken.get(label, 0) + overlap
    return max(spoken, key=spoken.get) if spoken else ''


def transcript(reply, turns=()):
    """'spk_0: …' lines, the format of the rest of the pipeline."""
    lines, speakers = [], {}
    for segment in reply.get('segments') or []:
        text = ' '.join(str(segment.get('text') or '').split()) if isinstance(segment, dict) else ''
        if not text:
            continue
        label = _speaker(segment, turns) or (lines[-1][0] if lines else 'spk_0')
        speaker = speakers.setdefault(label, f'spk_{len(speakers)}')
        if lines and lines[-1][0] == speaker:
            lines[-1][1].append(text)
        else:
            lines.append((speaker, [text]))
    return '\n'.join(f'{speaker}: {" ".join(parts)}' for speaker, parts in lines)


def language_of(reply):
    code = str(reply.get('language') or '').strip().lower()
    return LANGUAGES.get(code, code)
