"""Notifier Lambda — SES email notification on pipeline completion."""

import json
import logging
import os

logger = logging.getLogger()
logger.setLevel(logging.INFO)

ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
SES_FROM_EMAIL = os.environ.get('SES_FROM_EMAIL', '')
ALLOWED_ORIGINS = os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000')

CORS_HEADERS = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.split(',')[0] if ALLOWED_ORIGINS else '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'OPTIONS,POST,GET',
}


def lambda_handler(event, context):
    """Send email notification when pipeline processing completes.

    # TODO: Implement actual logic
    - Read assessment result from event/DynamoDB
    - Format notification email with summary
    - Send via SES to configured recipients
    - Update assessment status to NOTIFIED (final state)
    """
    logger.info(json.dumps({'message': 'Notifier invoked', 'event_keys': list(event.keys())}))

    try:
        # TODO: Implement actual logic
        return {
            'statusCode': 200,
            'headers': CORS_HEADERS,
            'body': json.dumps({
                'message': 'Notifier stub — not yet implemented',
            }),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Notification failed', 'error': str(e)}))
        return {
            'statusCode': 500,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': 'Internal server error'}),
        }
