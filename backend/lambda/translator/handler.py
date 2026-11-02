"""Translator Lambda — AWS Translate with Claude fallback for Burmese/Kurdish."""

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
    """Translate transcript to English.

    # TODO: Implement actual logic
    - Detect source language from assessment metadata
    - Use AWS Translate for supported languages (fr, es, sw, ar)
    - Fall back to Claude on Bedrock for Burmese (my-MM) and Kurdish
    - Store translated text in S3 work/ prefix
    - Update assessment status to TRANSLATED
    """
    logger.info(json.dumps({'message': 'Translator invoked', 'event_keys': list(event.keys())}))

    try:
        # TODO: Implement actual logic
        return {
            'statusCode': 200,
            'headers': CORS_HEADERS,
            'body': json.dumps({
                'message': 'Translator stub — not yet implemented',
            }),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Translation failed', 'error': str(e)}))
        return {
            'statusCode': 500,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': 'Internal server error'}),
        }
