"""Extractor Lambda — Claude extracts structured needs-assessment data from the redacted transcript."""

import os
import re

import boto3

from common import (
    DEFAULT_CLAUDE_MODEL_ID,
    converse_text,
    log_error,
    log_info,
    parse_model_json,
    read_s3_text,
    require_assessment_id,
    set_assessment_status,
    write_s3_json,
)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
CLAUDE_MODEL_ID = os.environ.get('CLAUDE_MODEL_ID', DEFAULT_CLAUDE_MODEL_ID)

s3_client = boto3.client('s3')
bedrock_client = boto3.client('bedrock-runtime')
dynamodb = boto3.resource('dynamodb')

SEVERITY_ORDER = {'critical': 4, 'high': 3, 'medium': 2, 'low': 1}

EXTRACTION_PROMPT = """Analyze this humanitarian needs assessment interview transcript and extract structured data in JSON format with these fields:
{
  "summary": "string - 2-3 sentence plain-language summary of what participants describe",
  "location": "string - the ONE place this interview took place, as a short name: 'Town, Region, Country' (e.g. 'Uribia, La Guajira, Colombia', or 'Near Uribia, La Guajira, Colombia'). Use only place names said in the transcript. Do NOT describe the site (camps, settlements, buildings, roads, borders, landmarks), do NOT use parentheses, and do NOT guess or hedge ('likely', 'possibly', 'undisclosed', 'unspecified'). If only the country is clearly stated, give just the country; if no place is named, use an empty string",
  "needs": [{
    "category": "string (one of: food, water, shelter, health, education, protection, livelihood)",
    "severity": "string (one of: critical, high, medium, low)",
    "description": "string - brief description of the need",
    "affectedPopulation": "string - who is affected",
    "quote": "string - one short verbatim quote from the transcript supporting this need, or empty string"
  }],
  "demographics": {
    "totalMentioned": "number",
    "children": "number",
    "women": "number",
    "elderly": "number",
    "disabled": "number"
  },
  "urgentIssues": ["string - list of urgent issues"],
  "recommendations": ["string - list of recommendations"],
  "keyQuotes": ["string - key quotes from the transcript"]
}

Return ONLY the JSON object, no other text.

Transcript:
"""


MAX_LOCATION_CHARS = 80
_HEDGE = re.compile(r'\b(?:likely|probably|possibly|presumably|perhaps|maybe)\b(?:\s+in\b)?', re.IGNORECASE)
_VAGUE = re.compile(r'\b(?:unspecified|undisclosed|unknown|unnamed|not specified|not stated|not mentioned)\b', re.IGNORECASE)


def clean_location(raw):
    """Keep only place names: 'Near Uribia, La Guajira, Colombia'. Drops parenthetical
    descriptions, hedging words and vague parts ('Unspecified settlement…'); '' if nothing is left."""
    text = raw if isinstance(raw, str) else ''
    text = re.sub(r'\([^)]*\)', '', text)
    text = _HEDGE.sub('', text)
    parts = [' '.join(p.split()) for p in text.split(',')]
    parts = [p.strip(' .;:-') for p in parts if p.strip(' .;:-') and not _VAGUE.search(p)]
    return ', '.join(parts)[:MAX_LOCATION_CHARS].strip(' ,')


def _max_severity(needs):
    return max((n.get('severity', 'low') for n in needs), key=lambda s: SEVERITY_ORDER.get(s, 0), default='low')


def lambda_handler(event, context):
    """Extract needs, demographics, urgent issues and quotes; store as JSON in S3."""
    try:
        assessment_id = require_assessment_id(event)
        redacted_key = event.get('redactedS3Key', '')
        log_info('Starting insight extraction', assessmentId=assessment_id, redactedS3Key=redacted_key)

        transcript = read_s3_text(s3_client, BUCKET_NAME, redacted_key)
        extracted = parse_model_json(converse_text(bedrock_client, CLAUDE_MODEL_ID, EXTRACTION_PROMPT + transcript))

        needs = extracted.get('needs', [])
        location = clean_location(extracted.get('location'))
        extracted['location'] = location
        max_severity = _max_severity(needs)

        extracted_key = f'work/{assessment_id}/extracted.json'
        write_s3_json(s3_client, BUCKET_NAME, extracted_key, extracted)

        if ASSESSMENTS_TABLE:
            set_assessment_status(
                dynamodb.Table(ASSESSMENTS_TABLE),
                assessment_id,
                'extracted',
                extractedLocation=location,
                needCategories=sorted({n.get('category', '') for n in needs}),
                maxSeverity=max_severity,
                needCount=len(needs),
            )

        log_info('Extraction complete', assessmentId=assessment_id, extractedS3Key=extracted_key,
                 location=location, needCount=len(needs), maxSeverity=max_severity)
        return {
            'assessmentId': assessment_id,
            'extractedS3Key': extracted_key,
            'location': location,
            'needCount': len(needs),
        }
    except Exception as e:
        log_error('Extraction failed', error=str(e))
        raise
