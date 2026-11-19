"""Redactor Lambda — union of 4 PII detection methods with span merging and token mapping.

Methods: regex, Comprehend PII, Comprehend entities, Claude (indirect identifiers).
Overlapping spans are merged; each is replaced by a [PII-TYPE-N] token whose
original text is stored (KMS-encrypted) in the token-map table.
"""

import os
import re

import boto3

from common import (
    DEFAULT_CLAUDE_MODEL_ID,
    converse_text,
    log_error,
    log_info,
    log_warning,
    parse_model_json,
    read_s3_text,
    require_assessment_id,
    set_assessment_status,
    write_s3_text,
)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
TOKEN_MAP_TABLE = os.environ.get('TOKEN_MAP_TABLE', '')
CLAUDE_MODEL_ID = os.environ.get('CLAUDE_MODEL_ID', DEFAULT_CLAUDE_MODEL_ID)

# Spans below this confidence send the transcript to human review
REVIEW_CONFIDENCE_THRESHOLD = 0.7

s3_client = boto3.client('s3')
comprehend_client = boto3.client('comprehend')
bedrock_client = boto3.client('bedrock-runtime')
dynamodb = boto3.resource('dynamodb')

# Map Comprehend PII entity types to our standard types
COMPREHEND_PII_TYPE_MAP = {
    'NAME': 'PERSON',
    'ADDRESS': 'ADDRESS',
    'PHONE': 'PHONE',
    'EMAIL': 'EMAIL',
    'SSN': 'SSN',
    'DATE_TIME': 'DATE',
    'AGE': 'AGE',
    'BANK_ACCOUNT_NUMBER': 'FINANCIAL',
    'BANK_ROUTING': 'FINANCIAL',
    'CREDIT_DEBIT_NUMBER': 'FINANCIAL',
    'CREDIT_DEBIT_CVV': 'FINANCIAL',
    'CREDIT_DEBIT_EXPIRY': 'FINANCIAL',
    'IP_ADDRESS': 'IP_ADDRESS',
    'MAC_ADDRESS': 'MAC_ADDRESS',
    'URL': 'URL',
    'USERNAME': 'USERNAME',
    'PASSWORD': 'PASSWORD',
    'DRIVER_ID': 'ID',
    'PASSPORT_NUMBER': 'ID',
    'INTERNATIONAL_BANK_ACCOUNT_NUMBER': 'FINANCIAL',
    'SWIFT_CODE': 'FINANCIAL',
    'PIN': 'PIN',
    'AWS_ACCESS_KEY': 'CREDENTIAL',
    'AWS_SECRET_KEY': 'CREDENTIAL',
    'LICENSE_PLATE': 'LICENSE_PLATE',
    'VEHICLE_IDENTIFICATION_NUMBER': 'VIN',
}


def _chunk_text_with_offsets(text, max_bytes=5000):
    """Split text into chunks within max_bytes UTF-8, returning (chunk, char_offset) tuples."""
    chunks = []
    start = 0

    while start < len(text):
        # Estimate end position (most chars are 1-3 bytes in UTF-8)
        end = start + max_bytes
        if end >= len(text):
            chunks.append((text[start:], start))
            break

        # Shrink until chunk fits in max_bytes
        while len(text[start:end].encode('utf-8')) > max_bytes:
            end -= 500
            if end <= start:
                end = start + 1
                break

        # Try to break at a sentence boundary for cleaner chunks
        chunk = text[start:end]
        dot_pos = chunk.rfind('. ')
        if dot_pos > len(chunk) // 2:
            end = start + dot_pos + 2
        else:
            newline_pos = chunk.rfind('\n')
            if newline_pos > len(chunk) // 2:
                end = start + newline_pos + 1
            else:
                space_pos = chunk.rfind(' ')
                if space_pos > len(chunk) // 2:
                    end = start + space_pos + 1

        chunks.append((text[start:end], start))
        start = end

    return chunks


def _detect_regex_pii(text):
    """Detect PII using regex patterns for SSN, phone, email, DOB, GPS, address."""
    spans = []

    patterns = [
        # SSN: 123-45-6789
        (r'\d{3}-\d{2}-\d{4}', 'SSN'),
        # Phone numbers: multiple formats
        (r'(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)?\d{3}[-.\s]?\d{4}', 'PHONE'),
        # Email addresses
        (r'[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}', 'EMAIL'),
        # Dates: MM/DD/YYYY, DD-MM-YYYY
        (r'\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b', 'DOB'),
        # Dates: YYYY-MM-DD
        (r'\b\d{4}-\d{2}-\d{2}\b', 'DOB'),
        # Dates: Month DD, YYYY
        (
            r'\b(?:January|February|March|April|May|June|July|August|September|'
            r'October|November|December)\s+\d{1,2},?\s+\d{4}\b'
        , 'DOB'),
        # GPS coordinates: decimal lat/lon
        (r'-?\d{1,3}\.\d{4,},\s*-?\d{1,3}\.\d{4,}', 'GPS'),
        # Street addresses: number + street name + suffix
        (
            r'\b\d{1,5}\s+[A-Za-z]+(?:\s+[A-Za-z]+)*\s+'
            r'(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|'
            r'Lane|Ln|Court|Ct|Way|Place|Pl)\b'
        , 'ADDRESS'),
    ]

    for pattern, pii_type in patterns:
        for match in re.finditer(pattern, text, re.IGNORECASE):
            spans.append({
                'start': match.start(),
                'end': match.end(),
                'type': pii_type,
                'text': match.group(),
                'confidence': 1.0,
                'detectedBy': ['regex'],
            })

    return spans


def _detect_comprehend_pii(text):
    """Detect PII using AWS Comprehend PII detection, chunked to 5000 bytes."""
    spans = []
    chunks = _chunk_text_with_offsets(text, max_bytes=5000)

    for chunk_text, char_offset in chunks:
        try:
            response = comprehend_client.detect_pii_entities(
                Text=chunk_text,
                LanguageCode='en',
            )
            for entity in response.get('Entities', []):
                pii_type = COMPREHEND_PII_TYPE_MAP.get(entity['Type'], entity['Type'])
                start = entity['BeginOffset'] + char_offset
                end = entity['EndOffset'] + char_offset
                spans.append({
                    'start': start,
                    'end': end,
                    'type': pii_type,
                    'text': text[start:end],
                    'confidence': entity.get('Score', 0.9),
                    'detectedBy': ['comprehend_pii'],
                })
        except Exception as e:
            log_warning('Comprehend PII detection failed for chunk', error=str(e))

    return spans


def _detect_comprehend_entities(text):
    """Detect entities using AWS Comprehend, filtering for PII-relevant types."""
    spans = []
    target_types = {'PERSON', 'LOCATION', 'DATE', 'ORGANIZATION'}
    chunks = _chunk_text_with_offsets(text, max_bytes=5000)

    for chunk_text, char_offset in chunks:
        try:
            response = comprehend_client.detect_entities(
                Text=chunk_text,
                LanguageCode='en',
            )
            for entity in response.get('Entities', []):
                if entity['Type'] in target_types:
                    start = entity['BeginOffset'] + char_offset
                    end = entity['EndOffset'] + char_offset
                    spans.append({
                        'start': start,
                        'end': end,
                        'type': entity['Type'],
                        'text': text[start:end],
                        'confidence': entity.get('Score', 0.9),
                        'detectedBy': ['comprehend_entities'],
                    })
        except Exception as e:
            log_warning('Comprehend entity detection failed for chunk', error=str(e))

    return spans


def _detect_claude_pii(text):
    """Detect indirect PII identifiers using Bedrock Claude."""
    prompt = (
        'Identify ALL personally identifiable information in this text including '
        'indirect identifiers like health conditions tied to individuals, family '
        'relationships, tribal affiliations, job titles with locations, and any '
        'information that could identify someone. Return a JSON array of objects '
        'with text, type, start, end fields. Return ONLY the JSON array, no other text.\n\n'
        f'{text}'
    )

    try:
        entities = parse_model_json(converse_text(bedrock_client, CLAUDE_MODEL_ID, prompt))
        return [
            {
                'start': entity.get('start', 0),
                'end': entity.get('end', 0),
                'type': entity.get('type', 'INDIRECT_PII'),
                'text': entity.get('text', ''),
                'confidence': 0.85,
                'detectedBy': ['claude'],
            }
            for entity in entities
        ]
    except Exception as e:
        # Best-effort: the other three detectors still run
        log_warning('Claude PII detection failed', error=str(e))
        return []


def _merge_spans(all_spans):
    """Merge overlapping or adjacent PII spans, keeping higher-confidence type."""
    if not all_spans:
        return []

    # Sort by start position, then by confidence descending for tie-breaking
    sorted_spans = sorted(all_spans, key=lambda s: (s['start'], -s['confidence']))

    merged = [sorted_spans[0].copy()]

    for span in sorted_spans[1:]:
        last = merged[-1]

        # Overlapping or adjacent: span B starts before span A ends
        if span['start'] <= last['end']:
            # Extend end if this span reaches further
            if span['end'] > last['end']:
                last['end'] = span['end']
            # Keep higher-confidence type
            if span['confidence'] > last['confidence']:
                last['type'] = span['type']
                last['confidence'] = span['confidence']
            # Combine detectedBy lists
            existing = set(last.get('detectedBy', []))
            new_methods = set(span.get('detectedBy', []))
            last['detectedBy'] = list(existing | new_methods)
        else:
            merged.append(span.copy())

    return merged


def _redact_text(text, merged_spans, assessment_id):
    """Replace PII spans with [PII-TYPE-N] tokens and build token mappings."""
    if not merged_spans:
        return text, []

    token_mappings = []
    token_counter = 0
    redacted_parts = []
    last_end = 0

    # Process spans in order of their position in the text
    for span in sorted(merged_spans, key=lambda s: s['start']):
        token_counter += 1
        original_text = text[span['start']:span['end']]
        pii_type = span['type']
        token = f'[PII-{pii_type}-{token_counter}]'

        # Append text before this span, then the token
        redacted_parts.append(text[last_end:span['start']])
        redacted_parts.append(token)
        last_end = span['end']

        token_mappings.append({
            'tokenId': f'{assessment_id}-{token_counter}',
            'assessmentId': assessment_id,
            'originalText': original_text,
            'piiType': pii_type,
            'detectedBy': span.get('detectedBy', []),
        })

    # Append remaining text after the last span
    redacted_parts.append(text[last_end:])
    redacted_text = ''.join(redacted_parts)

    return redacted_text, token_mappings


def lambda_handler(event, context):
    """Redact PII from the translated transcript and store the clean text."""
    try:
        assessment_id = require_assessment_id(event)
        translated_key = event.get('translatedS3Key', '')
        log_info('Starting PII redaction', assessmentId=assessment_id, translatedS3Key=translated_key)

        text = read_s3_text(s3_client, BUCKET_NAME, translated_key)

        detections = {
            'regex': _detect_regex_pii(text),
            'comprehendPii': _detect_comprehend_pii(text),
            'comprehendEntities': _detect_comprehend_entities(text),
            'claude': _detect_claude_pii(text),
        }
        log_info('PII detection complete', assessmentId=assessment_id,
                 **{f'{name}Count': len(spans) for name, spans in detections.items()})

        merged_spans = _merge_spans([span for spans in detections.values() for span in spans])
        redacted_text, token_mappings = _redact_text(text, merged_spans, assessment_id)

        if TOKEN_MAP_TABLE and token_mappings:
            with dynamodb.Table(TOKEN_MAP_TABLE).batch_writer() as batch:
                for mapping in token_mappings:
                    batch.put_item(Item=mapping)
            log_info('Token mappings stored', assessmentId=assessment_id, tokenCount=len(token_mappings))

        redacted_key = f'clean/{assessment_id}/redacted.txt'
        write_s3_text(s3_client, BUCKET_NAME, redacted_key, redacted_text)

        flagged_for_review = any(s.get('confidence', 1.0) < REVIEW_CONFIDENCE_THRESHOLD for s in merged_spans)
        if flagged_for_review:
            review_key = f'review-flagged/{assessment_id}/redacted.txt'
            write_s3_text(s3_client, BUCKET_NAME, review_key, redacted_text)
            log_info('Low-confidence PII detected, flagged for review', assessmentId=assessment_id, reviewKey=review_key)

        if ASSESSMENTS_TABLE:
            # Counts per check (before merging overlaps) and the final number of identifiers
            # removed — shown on the recording page so reviewers can see what was anonymized.
            set_assessment_status(
                dynamodb.Table(ASSESSMENTS_TABLE), assessment_id, 'redacted',
                redactionCounts={name: len(spans) for name, spans in detections.items()},
                piiCount=len(merged_spans),
            )

        log_info('Redaction complete', assessmentId=assessment_id, redactedS3Key=redacted_key,
                 piiCount=len(merged_spans), flaggedForReview=flagged_for_review)
        return {
            'assessmentId': assessment_id,
            'redactedS3Key': redacted_key,
            'piiCount': len(merged_spans),
            'flaggedForReview': flagged_for_review,
        }
    except Exception as e:
        log_error('Redaction failed', error=str(e))
        raise
