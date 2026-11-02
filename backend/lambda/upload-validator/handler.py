"""Upload Validator Lambda — validates metadata and stores audio in S3."""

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
    """Validate uploaded audio metadata and store in S3 raw/ prefix.

    # TODO: Implement actual logic
    - Parse and validate metadata (language, location, interviewer)
    - Generate presigned URL or accept base64 audio
    - Store audio in s3://{BUCKET_NAME}/raw/
    - Create assessment record in DynamoDB
    """
    logger.info(json.dumps({'message': 'Upload validation request received', 'event_keys': list(event.keys())}))

    try:
        body = json.loads(event.get('body', '{}')) if isinstance(event.get('body'), str) else event.get('body', {})

        # TODO: Implement actual logic
        assessment_id = 'stub-assessment-id'

        return {
            'statusCode': 200,
            'headers': CORS_HEADERS,
            'body': json.dumps({
                'message': 'Upload validation stub — not yet implemented',
                'assessmentId': assessment_id,
            }),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Upload validation failed', 'error': str(e)}))
        return {
            'statusCode': 500,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': 'Internal server error'}),
        }
