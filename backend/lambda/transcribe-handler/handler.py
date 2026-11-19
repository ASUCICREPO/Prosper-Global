"""Transcribe Handler Lambda — checks a Transcribe job and stores the processed transcript.

Step Functions waits between polls (WaitForTranscription); this Lambda never sleeps.
"""

import json
import os

import boto3

from common import log_error, log_info, log_warning, require_assessment_id, set_assessment_status, write_s3_text

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')

transcribe_client = boto3.client('transcribe')
s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')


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


def lambda_handler(event, context):
    """Return 'transcribing' while the job runs; on completion store the transcript."""
    try:
        assessment_id = require_assessment_id(event)
        job_name = event.get('transcriptionJobName', '')
        if not job_name:
            raise ValueError('Missing assessmentId or transcriptionJobName')

        job = transcribe_client.get_transcription_job(TranscriptionJobName=job_name)['TranscriptionJob']
        job_status = job['TranscriptionJobStatus']

        if job_status == 'FAILED':
            reason = job.get('FailureReason', 'Unknown')
            log_error('Transcription job failed', assessmentId=assessment_id, reason=reason)
            raise RuntimeError(f'Transcription job failed: {reason}')
        if job_status in ('QUEUED', 'IN_PROGRESS'):
            return {'assessmentId': assessment_id, 'transcriptionJobName': job_name, 'status': 'transcribing'}
        if job_status != 'COMPLETED':
            raise RuntimeError(f'Unexpected transcription status: {job_status}')

        obj = s3_client.get_object(Bucket=BUCKET_NAME, Key=f'work/{assessment_id}/transcript.json')
        transcript_data = json.loads(obj['Body'].read().decode('utf-8'))
        full_transcript = transcript_data['results']['transcripts'][0]['transcript']
        processed = _parse_speaker_segments(transcript_data) or full_transcript

        processed_key = f'work/{assessment_id}/processed-transcript.txt'
        write_s3_text(s3_client, BUCKET_NAME, processed_key, processed)
        log_info('Processed transcript stored', assessmentId=assessment_id, key=processed_key)

        table = dynamodb.Table(ASSESSMENTS_TABLE)
        item = table.get_item(Key={'assessmentId': assessment_id}).get('Item', {})
        language = item.get('language') or job.get('LanguageCode', '')
        if not language:
            raise ValueError('Completed transcription has no detected language')

        set_assessment_status(table, assessment_id, 'transcribed')
        return {
            'assessmentId': assessment_id,
            'status': 'transcribed',
            'transcriptS3Key': processed_key,
            'language': language,
        }
    except Exception as e:
        log_error('Transcribe handling failed', error=str(e))
        raise
