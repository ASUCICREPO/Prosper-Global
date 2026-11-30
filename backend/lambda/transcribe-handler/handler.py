"""Transcribe Handler Lambda — checks a transcription and stores the processed transcript.

Amazon Transcribe does every recording. Whisper (whisper.py) is only a backup: when Transcribe's
confidence is very low (quality.py), or it fails and there is no transcript at all. If Whisper is
unavailable or unreliable too, the recording stops with a reason: it never reaches the notes or a report.

Step Functions waits between polls (WaitForTranscription); this Lambda never sleeps.
"""

import json
import os
import time

import boto3

import quality
import whisper
from common import log_error, log_info, log_warning, require_assessment_id, set_assessment_status, write_s3_text

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')

transcribe_client = boto3.client('transcribe')
s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')
sagemaker_client = boto3.client('sagemaker-runtime')

WHISPER_DEADLINE_S = 90 * 60  # a cold GPU takes ~10 minutes; the pipeline itself stops after 4 hours


class UnreliableTranscriptError(Exception):
    """No engine understood the recording."""


def _parse_speaker_segments(transcript_data):
    """Turn Transcribe speaker labels into 'spk_0: ...' lines (empty string if unavailable)."""
    try:
        results = transcript_data.get('results', {})
        segments = results.get('speaker_labels', {}).get('segments', [])
        if not segments:
            return ''

        time_to_speaker = {
            seg_item['start_time']: segment.get('speaker_label', '')
            for segment in segments
            for seg_item in segment.get('items', [])
            if seg_item.get('start_time')
        }

        lines = []
        current_speaker = None
        current_words = []
        for item in results.get('items', []):
            content = item.get('alternatives', [{}])[0].get('content', '')
            if item.get('type') == 'punctuation':
                if current_words:
                    current_words[-1] += content
                continue

            speaker = time_to_speaker.get(item.get('start_time', ''), current_speaker)
            if speaker != current_speaker and current_speaker is not None:
                lines.append(f'{current_speaker}: {" ".join(current_words)}')
                current_words = []
            current_speaker = speaker
            current_words.append(content)

        if current_words and current_speaker:
            lines.append(f'{current_speaker}: {" ".join(current_words)}')
        return '\n'.join(lines)
    except (KeyError, IndexError, TypeError) as e:
        log_warning('Speaker diarization parsing failed', error=str(e))
        return ''


def _item(assessment_id):
    return dynamodb.Table(ASSESSMENTS_TABLE).get_item(Key={'assessmentId': assessment_id}).get('Item', {})


def _stop(assessment_id, problem):
    """Say why on the recording, then fail the pipeline run."""
    reason = f'The speech could not be transcribed: {problem}. The recording is not used in reports'
    dynamodb.Table(ASSESSMENTS_TABLE).update_item(
        Key={'assessmentId': assessment_id}, UpdateExpression='SET failureDetail = :r', ExpressionAttributeValues={':r': reason})
    log_warning('Recording stopped: unreliable transcript', assessmentId=assessment_id, problem=problem)
    raise UnreliableTranscriptError(reason)


def _store(assessment_id, text, language, engine, confidence):
    processed_key = f'work/{assessment_id}/processed-transcript.txt'
    write_s3_text(s3_client, BUCKET_NAME, processed_key, text)
    details = {'transcriptionEngine': engine, 'detectedLanguage': language}
    if confidence is not None:
        details['transcriptionConfidence'] = round(confidence * 100)
    set_assessment_status(dynamodb.Table(ASSESSMENTS_TABLE), assessment_id, 'transcribed', **details)
    log_info('Processed transcript stored', assessmentId=assessment_id, engine=engine, language=language,
             confidence=details.get('transcriptionConfidence'))
    return {'assessmentId': assessment_id, 'status': 'transcribed', 'transcriptS3Key': processed_key, 'language': language}


def _transcribe_result(assessment_id):
    """Amazon Transcribe's own result, or None (it has none when the job failed)."""
    try:
        return json.loads(s3_client.get_object(Bucket=BUCKET_NAME, Key=f'work/{assessment_id}/transcript.json')['Body'].read())
    except Exception as err:
        log_warning('No Transcribe result for speaker labels', assessmentId=assessment_id, error=type(err).__name__)
        return None


def _try_whisper(assessment_id, problem):
    item = _item(assessment_id)
    log_info('Amazon Transcribe result not usable', assessmentId=assessment_id, problem=problem)
    sent = whisper.submit(s3_client, sagemaker_client, BUCKET_NAME, assessment_id, item.get('s3Key', ''), item.get('language', ''))
    if not sent:
        _stop(assessment_id, problem)
    return {'assessmentId': assessment_id, 'transcriptionJobName': '', 'status': 'transcribing', 'transcribeProblem': problem,
            'whisper': {**sent, 'startedAt': int(time.time())}}


def _check_whisper(assessment_id, event):
    job = event['whisper']
    reply, problem = whisper.result(s3_client, BUCKET_NAME, job.get('output', ''), job.get('failure', ''))
    if reply is None and not problem:
        if time.time() - int(job.get('startedAt') or 0) > WHISPER_DEADLINE_S:
            _stop(assessment_id, f'{event.get("transcribeProblem", "")}; the second engine (Whisper) did not answer in time')
        return {key: event[key] for key in ('assessmentId', 'transcriptionJobName', 'status', 'transcribeProblem', 'whisper') if key in event}
    confidence = None
    if reply is not None:
        confidence, problem = quality.whisper_quality(reply)
        if not problem and not whisper.language_of(reply):
            problem = 'the language could not be identified'
    if problem:
        _stop(assessment_id, f'{event.get("transcribeProblem", "")}; second engine (Whisper): {problem}')
    text = whisper.transcript(reply, whisper.speaker_turns(_transcribe_result(assessment_id)))
    return _store(assessment_id, text, whisper.language_of(reply), 'whisper', confidence)


def lambda_handler(event, context):
    """Return 'transcribing' while an engine works; on completion store the transcript."""
    try:
        assessment_id = require_assessment_id(event)
        if event.get('whisper'):
            return _check_whisper(assessment_id, event)
        if event.get('transcribeProblem'):
            return _try_whisper(assessment_id, event['transcribeProblem'])
        job_name = event.get('transcriptionJobName', '')
        if not job_name:
            raise ValueError('Missing assessmentId or transcriptionJobName')

        job = transcribe_client.get_transcription_job(TranscriptionJobName=job_name)['TranscriptionJob']
        job_status = job['TranscriptionJobStatus']

        if job_status == 'FAILED':
            reason = job.get('FailureReason', 'Unknown')
            log_error('Transcription job failed', assessmentId=assessment_id, reason=reason)
            return _try_whisper(assessment_id, f'Amazon Transcribe failed ({str(reason)[:150].rstrip(".")})')
        if job_status in ('QUEUED', 'IN_PROGRESS'):
            return {'assessmentId': assessment_id, 'transcriptionJobName': job_name, 'status': 'transcribing'}
        if job_status != 'COMPLETED':
            raise RuntimeError(f'Unexpected transcription status: {job_status}')

        obj = s3_client.get_object(Bucket=BUCKET_NAME, Key=f'work/{assessment_id}/transcript.json')
        transcript_data = json.loads(obj['Body'].read().decode('utf-8'))
        chosen = _item(assessment_id).get('language', '')
        confidence, problem = quality.transcribe_quality(transcript_data, detected=not chosen)
        if problem in quality.NO_SPEECH:
            _stop(assessment_id, problem)  # silence: a second engine has nothing to add
        if problem:
            return _try_whisper(assessment_id, problem)

        language = chosen or job.get('LanguageCode', '')
        if not language:
            raise ValueError('Completed transcription has no detected language')
        processed = _parse_speaker_segments(transcript_data) or transcript_data['results']['transcripts'][0]['transcript']
        return _store(assessment_id, processed, language, 'transcribe', confidence)
    except UnreliableTranscriptError:
        raise  # already logged
    except Exception as e:
        log_error('Transcribe handling failed', error=str(e))
        raise
