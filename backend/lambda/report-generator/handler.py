"""Report Generator Lambda — creates HTML dashboards per location."""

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
    """Generate HTML analytics dashboards from aggregated data.

    # TODO: Implement actual logic
    - Read aggregated data from DynamoDB
    - Generate Karamoja-style analytics dashboard HTML
    - Include charts: needs by category, severity distribution, location map
    - Store HTML report in S3
    - Handle GET /reports (list) and GET /reports/{reportId} (single)
    - Update assessment status to REPORTED
    """
    logger.info(json.dumps({'message': 'Report generator invoked', 'event_keys': list(event.keys())}))

    try:
        # TODO: Implement actual logic
        return {
            'statusCode': 200,
            'headers': CORS_HEADERS,
            'body': json.dumps({
                'message': 'Report generator stub — not yet implemented',
                'reports': [],
            }),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Report generation failed', 'error': str(e)}))
        return {
            'statusCode': 500,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': 'Internal server error'}),
        }
