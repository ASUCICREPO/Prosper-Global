"""Transcribe Starter Lambda — starts AWS Transcribe jobs with speaker diarization."""

import json
import logging
import os
import time

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
ALLOWED_ORIGINS = os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000')

transcribe_client = boto3.client('transcribe')
s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')

CORS_HEADERS = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.split(',')[0] if ALLOWED_ORIGINS else '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'OPTIONS,POST,GET',
}

LANGUAGE_MAP = {
    'fr-FR': 'fr-FR',
    'es-US': 'es-US',
    'sw-KE': 'sw-KE',
    'ar-AE': 'ar-AE',
}


def _extract_assessment_id(event):
    """Extract assessmentId from Step Functions or API Gateway event formats."""
    # Direct dict (Step Functions chaining)
    assessment_id = event.get('assessmentId')
    if assessment_id:
        return assessment_id

    # API Gateway response format — body as string
    body = event.get('body', '{}')
    if isinstance(body, str):
        try:
            parsed = json.loads(body)
            assessment_id = parsed.get('assessmentId')
            if assessment_id:
                return assessment_id
        except (json.JSONDecodeError, TypeError):
            pass

    # API Gateway response format — body as dict
    if isinstance(body, dict):
        assessment_id = body.get('assessmentId')
        if assessment_id:
            return assessment_id

    return None


def lambda_handler(event, context):
    """Start an AWS Transcribe job for the uploaded audio."""
    logger.info(json.dumps({'message': 'Transcribe starter invoked', 'event_keys': list(event.keys())}))

    try:
        assessment_id = _extract_assessment_id(event)
        if not assessment_id:
            logger.error(json.dumps({'message': 'Missing assessmentId in event'}))
            raise ValueError('Missing assessmentId')

        logger.info(json.dumps({'message': 'Starting transcription', 'assessmentId': assessment_id}))

        # Read assessment record to get s3Key and language
        table = dynamodb.Table(ASSESSMENTS_TABLE)
        response = table.get_item(Key={'assessmentId': assessment_id})
        item = response.get('Item', {})
        s3_key = item.get('s3Key', '')
        language = item.get('language', '')

        # Handle Burmese — Whisper fallback not yet implemented
        if language == 'my-MM':
            logger.warning(json.dumps({
                'message': 'Whisper fallback not yet implemented for Burmese',
                'assessmentId': assessment_id,
            }))
            table.update_item(
                Key={'assessmentId': assessment_id},
                UpdateExpression='SET #s = :s',
                ExpressionAttributeNames={'#s': 'status'},
                ExpressionAttributeValues={':s': 'transcribed'},
            )
            return {
                'assessmentId': assessment_id,
                'transcriptionJobName': 'burmese-stub',
                'status': 'transcribed',
                'transcriptS3Key': '',
            }

        # Map language code for Transcribe
        mapped_language = LANGUAGE_MAP.get(language, language)

        # Build unique job name
        job_name = f'acorn-{assessment_id}-{int(time.time())}'

        # Start transcription job with speaker diarization
        transcribe_client.start_transcription_job(
            TranscriptionJobName=job_name,
            Media={'MediaFileUri': f's3://{BUCKET_NAME}/{s3_key}'},
            LanguageCode=mapped_language,
            OutputBucketName=BUCKET_NAME,
            OutputKey=f'work/{assessment_id}/transcript.json',
            Settings={
                'ShowSpeakerLabels': True,
                'MaxSpeakerLabels': 10,
            },
        )

        logger.info(json.dumps({
            'message': 'Transcription job started',
            'assessmentId': assessment_id,
            'jobName': job_name,
            'language': mapped_language,
        }))

        # Update status to transcribing
        table.update_item(
            Key={'assessmentId': assessment_id},
            UpdateExpression='SET #s = :s',
            ExpressionAttributeNames={'#s': 'status'},
            ExpressionAttributeValues={':s': 'transcribing'},
        )

        return {
            'assessmentId': assessment_id,
            'transcriptionJobName': job_name,
            'status': 'transcribing',
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Transcribe start failed', 'error': str(e)}))
        raise
