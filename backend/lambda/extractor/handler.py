"""Extractor Lambda — Claude extracts structured needs assessment data."""

import json
import logging
import os

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
CLAUDE_MODEL_ID = os.environ.get('CLAUDE_MODEL_ID', 'us.anthropic.claude-sonnet-4-5-20250929-v1:0')
ALLOWED_ORIGINS = os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000')

s3_client = boto3.client('s3')
bedrock_client = boto3.client('bedrock-runtime')
dynamodb = boto3.resource('dynamodb')

CORS_HEADERS = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.split(',')[0] if ALLOWED_ORIGINS else '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'OPTIONS,POST,GET',
}

SEVERITY_ORDER = {'critical': 4, 'high': 3, 'medium': 2, 'low': 1}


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
    """Extract structured needs assessment data from redacted transcript using Claude."""
    logger.info(json.dumps({'message': 'Extractor invoked', 'event_keys': list(event.keys())}))

    try:
        assessment_id = _extract_assessment_id(event)
        redacted_s3_key = event.get('redactedS3Key', '')

        if not assessment_id:
            logger.error(json.dumps({'message': 'Missing assessmentId in event'}))
            raise ValueError('Missing assessmentId')

        logger.info(json.dumps({
            'message': 'Starting insight extraction',
            'assessmentId': assessment_id,
            'redactedS3Key': redacted_s3_key,
        }))

        # Read redacted text from S3
        obj = s3_client.get_object(Bucket=BUCKET_NAME, Key=redacted_s3_key)
        redacted_text = obj['Body'].read().decode('utf-8')

        # Build extraction prompt for Claude
        prompt = (
            'Analyze this humanitarian needs assessment interview transcript and extract '
            'structured data in JSON format with these fields:\n'
            '{\n'
            '  "location": "string — geographic location of the assessment",\n'
            '  "needs": [{\n'
            '    "category": "string (one of: food, water, shelter, health, education, protection, livelihood)",\n'
            '    "severity": "string (one of: critical, high, medium, low)",\n'
            '    "description": "string — brief description of the need",\n'
            '    "affectedPopulation": "string — who is affected"\n'
            '  }],\n'
            '  "demographics": {\n'
            '    "totalMentioned": "number",\n'
            '    "children": "number",\n'
            '    "women": "number",\n'
            '    "elderly": "number",\n'
            '    "disabled": "number"\n'
            '  },\n'
            '  "urgentIssues": ["string — list of urgent issues"],\n'
            '  "recommendations": ["string — list of recommendations"],\n'
            '  "keyQuotes": ["string — key quotes from the transcript"]\n'
            '}\n\n'
            'Return ONLY the JSON object, no other text.\n\n'
            f'Transcript:\n{redacted_text}'
        )

        # Invoke Claude via Bedrock Converse API
        response = bedrock_client.converse(
            modelId=CLAUDE_MODEL_ID,
            messages=[{
                'role': 'user',
                'content': [{'text': prompt}],
            }],
            inferenceConfig={
                'maxTokens': 4096,
                'temperature': 0,
            },
        )

        response_text = response['output']['message']['content'][0]['text']

        # Strip markdown code fences if present
        cleaned = response_text.strip()
        if cleaned.startswith('```'):
            first_newline = cleaned.find('\n')
            if first_newline != -1:
                cleaned = cleaned[first_newline + 1:]
            if cleaned.endswith('```'):
                cleaned = cleaned[:-3]
            cleaned = cleaned.strip()

        parsed = json.loads(cleaned)

        needs = parsed.get('needs', [])

        logger.info(json.dumps({
            'message': 'Extraction complete',
            'assessmentId': assessment_id,
            'location': parsed.get('location', ''),
            'needCount': len(needs),
        }))

        # Store extracted JSON in S3
        extracted_key = f'work/{assessment_id}/extracted.json'
        s3_client.put_object(
            Bucket=BUCKET_NAME,
            Key=extracted_key,
            Body=json.dumps(parsed, indent=2).encode('utf-8'),
            ContentType='application/json',
        )

        # Determine max severity across all identified needs
        max_severity = 'low'
        max_severity_rank = 0
        for need in needs:
            rank = SEVERITY_ORDER.get(need.get('severity', 'low'), 0)
            if rank > max_severity_rank:
                max_severity_rank = rank
                max_severity = need.get('severity', 'low')

        # Update DynamoDB assessment record with extracted fields
        if ASSESSMENTS_TABLE:
            table = dynamodb.Table(ASSESSMENTS_TABLE)
            need_categories = list(set(n.get('category', '') for n in needs))
            table.update_item(
                Key={'assessmentId': assessment_id},
                UpdateExpression=(
                    'SET #s = :s, extractedLocation = :loc, '
                    'needCategories = :cats, maxSeverity = :sev, needCount = :nc'
                ),
                ExpressionAttributeNames={'#s': 'status'},
                ExpressionAttributeValues={
                    ':s': 'extracted',
                    ':loc': parsed.get('location', ''),
                    ':cats': need_categories,
                    ':sev': max_severity,
                    ':nc': len(needs),
                },
            )

        logger.info(json.dumps({
            'message': 'Assessment record updated',
            'assessmentId': assessment_id,
            'extractedS3Key': extracted_key,
            'location': parsed.get('location', ''),
            'needCount': len(needs),
            'maxSeverity': max_severity,
        }))

        return {
            'assessmentId': assessment_id,
            'extractedS3Key': extracted_key,
            'location': parsed.get('location', ''),
            'needCount': len(needs),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Extraction failed', 'error': str(e)}))
        raise
