"""Transcribe Starter Lambda — starts AWS Transcribe jobs with speaker diarization."""

import json
import logging
import os

logger = logging.getLogger()
logger.setLevel(logging.INFO)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
ALLOWED_ORIGINS = os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000')

CORS_HEADERS = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.split(',')[0] if ALLOWED_ORIGINS else '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'OPTIONS,POST,GET',
}


def lambda_handler(event, context):
    """Start an AWS Transcribe job for the uploaded audio.

    # TODO: Implement actual logic
    - Read assessment record to get audio S3 key and language
    - Start Transcribe job with speaker diarization settings
    - Update assessment status to TRANSCRIBING
    """
    logger.info(json.dumps({'message': 'Transcribe starter invoked', 'event_keys': list(event.keys())}))

    try:
        # TODO: Implement actual logic
        return {
            'statusCode': 200,
            'headers': CORS_HEADERS,
            'body': json.dumps({
                'message': 'Transcribe starter stub — not yet implemented',
                'transcriptionJobName': 'stub-job',
            }),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Transcribe start failed', 'error': str(e)}))
        return {
            'statusCode': 500,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': 'Internal server error'}),
        }
