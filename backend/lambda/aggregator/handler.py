"""Aggregator Lambda — groups extracted data by location."""

import json
import logging
import os

logger = logging.getLogger()
logger.setLevel(logging.INFO)

ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
ALLOWED_ORIGINS = os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000')

CORS_HEADERS = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.split(',')[0] if ALLOWED_ORIGINS else '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'OPTIONS,POST,GET',
}


def lambda_handler(event, context):
    """Aggregate extracted assessment data by location.

    # TODO: Implement actual logic
    - Query assessments table for extracted records
    - Group by location (e.g., Karamoja sub-regions)
    - Calculate aggregate statistics per location
    - Store aggregated results in DynamoDB
    - Update assessment status to AGGREGATED
    """
    logger.info(json.dumps({'message': 'Aggregator invoked', 'event_keys': list(event.keys())}))

    try:
        # TODO: Implement actual logic
        return {
            'statusCode': 200,
            'headers': CORS_HEADERS,
            'body': json.dumps({
                'message': 'Aggregator stub — not yet implemented',
            }),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Aggregation failed', 'error': str(e)}))
        return {
            'statusCode': 500,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': 'Internal server error'}),
        }
