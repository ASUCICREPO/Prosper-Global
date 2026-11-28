"""Transcribe Starter Lambda — starts an AWS Transcribe job with speaker diarization."""

import os
from urllib.parse import quote

import boto3
from botocore.exceptions import ClientError

from common import log_error, log_info, log_warning, require_assessment_id, set_assessment_status

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')

transcribe_client = boto3.client('transcribe')
s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')

# Languages passed to Transcribe explicitly; anything else uses auto-detection.
LANGUAGE_MAP = {
    'fr-FR': 'fr-FR',
    'es-US': 'es-US',
    'sw-KE': 'sw-KE',
    'ar-AE': 'ar-AE',
    'my-MM': 'my-MM',
}


def lambda_handler(event, context):
    """Start an AWS Transcribe job for the uploaded audio."""
    try:
        assessment_id = require_assessment_id(event)
        log_info('Starting transcription', assessmentId=assessment_id)

        table = dynamodb.Table(ASSESSMENTS_TABLE)
        item = table.get_item(Key={'assessmentId': assessment_id}, ConsistentRead=True).get('Item', {})
        s3_key = item.get('s3Key', '')
        language = item.get('language', '')

        if not item or not BUCKET_NAME or not s3_key.startswith(f'raw/{assessment_id}/'):
            raise ValueError('Assessment must reference an uploaded object in its raw prefix')
        # Verify the exact stored key before handing the URI to Transcribe.
        s3_client.head_object(Bucket=BUCKET_NAME, Key=s3_key)

        job_name = f'acorn-{assessment_id}'
        job_params = {
            'TranscriptionJobName': job_name,
            'Media': {'MediaFileUri': f"s3://{BUCKET_NAME}/{quote(s3_key, safe='/')}"},
            'OutputBucketName': BUCKET_NAME,
            'OutputKey': f'work/{assessment_id}/transcript.json',
            'Settings': {'ShowSpeakerLabels': True, 'MaxSpeakerLabels': 10},
        }
        mapped_language = LANGUAGE_MAP.get(language)
        if mapped_language:
            job_params['LanguageCode'] = mapped_language
        else:
            job_params['IdentifyLanguage'] = True

        try:
            transcribe_client.start_transcription_job(**job_params)
        except ClientError as exc:
            code = exc.response['Error']['Code']
            if code == 'BadRequestException':
                # Transcribe can't take this file or language: the handler tries Whisper
                log_warning('Transcribe refused the recording', assessmentId=assessment_id, error=str(exc))
                set_assessment_status(table, assessment_id, 'transcribing')
                return {'assessmentId': assessment_id, 'transcriptionJobName': '', 'status': 'transcribing',
                        'transcribeProblem': 'Amazon Transcribe could not read the audio file'}
            # A retry after a lost response must reuse the assessment's existing job.
            if code != 'ConflictException':
                raise
            existing = transcribe_client.get_transcription_job(TranscriptionJobName=job_name)['TranscriptionJob']
            if existing.get('Media') != job_params['Media']:
                raise ValueError('Existing transcription job references different media') from exc

        log_info('Transcription job started', assessmentId=assessment_id, jobName=job_name,
                 language=mapped_language or 'auto-detect')
        set_assessment_status(table, assessment_id, 'transcribing')

        return {
            'assessmentId': assessment_id,
            'transcriptionJobName': job_name,
            'status': 'transcribing',
        }
    except Exception as e:
        log_error('Transcribe start failed', error=str(e))
        raise
