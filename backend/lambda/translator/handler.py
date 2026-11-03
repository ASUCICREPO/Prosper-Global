"""Translator Lambda — AWS Translate with Claude fallback for Burmese/Kurdish."""

import json
import logging
import os

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
ALLOWED_ORIGINS = os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000')
CLAUDE_MODEL_ID = os.environ.get('CLAUDE_MODEL_ID', 'us.anthropic.claude-sonnet-4-5-20250929-v1:0')

s3_client = boto3.client('s3')
translate_client = boto3.client('translate')
bedrock_client = boto3.client('bedrock-runtime')
dynamodb = boto3.resource('dynamodb')

CORS_HEADERS = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.split(',')[0] if ALLOWED_ORIGINS else '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'OPTIONS,POST,GET',
}

AWS_TRANSLATE_LANGS = {
    'fr-FR': 'fr',
    'es-US': 'es',
    'sw-KE': 'sw',
    'ar-AE': 'ar',
}

LANGUAGE_NAMES = {
    'my-MM': 'Burmese',
    'ku': 'Kurdish',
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


def _chunk_text(text, max_bytes=5000):
    """Split text into chunks of max_bytes to stay within AWS Translate limits."""
    chunks = []
    encoded = text.encode('utf-8')
    start = 0

    while start < len(encoded):
        end = min(start + max_bytes, len(encoded))

        if end < len(encoded):
            # Try to split at a newline or space boundary
            split_pos = encoded.rfind(b'\n', start, end)
            if split_pos == -1:
                split_pos = encoded.rfind(b' ', start, end)
            if split_pos > start:
                end = split_pos + 1

        chunk_bytes = encoded[start:end]
        chunks.append(chunk_bytes.decode('utf-8', errors='replace'))
        start = end

    return chunks


def _translate_with_aws(text, source_lang):
    """Translate text using AWS Translate, chunking to stay within limits."""
    chunks = _chunk_text(text, max_bytes=5000)
    translated_chunks = []

    for chunk in chunks:
        response = translate_client.translate_text(
            Text=chunk,
            SourceLanguageCode=source_lang,
            TargetLanguageCode='en',
        )
        translated_chunks.append(response['TranslatedText'])

    return ''.join(translated_chunks)


def _translate_with_bedrock(text, language_name):
    """Translate text using Bedrock Claude for unsupported languages."""
    prompt = (
        f'Translate the following {language_name} text to English. '
        f'Preserve speaker labels. Only output the translation, nothing else.\n\n{text}'
    )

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

    return response['output']['message']['content'][0]['text']


def lambda_handler(event, context):
    """Translate transcript to English."""
    logger.info(json.dumps({'message': 'Translator invoked', 'event_keys': list(event.keys())}))

    try:
        assessment_id = _extract_assessment_id(event)
        transcript_s3_key = event.get('transcriptS3Key', '')
        language = event.get('language', '')

        if not assessment_id:
            logger.error(json.dumps({'message': 'Missing assessmentId in event'}))
            raise ValueError('Missing assessmentId')

        logger.info(json.dumps({
            'message': 'Starting translation',
            'assessmentId': assessment_id,
            'language': language,
            'transcriptS3Key': transcript_s3_key,
        }))

        # Read transcript from S3
        transcript_obj = s3_client.get_object(Bucket=BUCKET_NAME, Key=transcript_s3_key)
        transcript_text = transcript_obj['Body'].read().decode('utf-8')

        translated_key = f'work/{assessment_id}/translated.txt'

        # If already English, skip translation
        if language.startswith('en'):
            logger.info(json.dumps({
                'message': 'Language is English, skipping translation',
                'assessmentId': assessment_id,
            }))
            s3_client.put_object(
                Bucket=BUCKET_NAME,
                Key=translated_key,
                Body=transcript_text.encode('utf-8'),
                ContentType='text/plain',
            )
            table = dynamodb.Table(ASSESSMENTS_TABLE)
            table.update_item(
                Key={'assessmentId': assessment_id},
                UpdateExpression='SET #s = :s',
                ExpressionAttributeNames={'#s': 'status'},
                ExpressionAttributeValues={':s': 'translated'},
            )
            return {
                'assessmentId': assessment_id,
                'translatedS3Key': translated_key,
            }

        # Translate using AWS Translate for supported languages
        if language in AWS_TRANSLATE_LANGS:
            source_lang = AWS_TRANSLATE_LANGS[language]
            logger.info(json.dumps({
                'message': 'Using AWS Translate',
                'assessmentId': assessment_id,
                'sourceLang': source_lang,
            }))
            translated_text = _translate_with_aws(transcript_text, source_lang)
        else:
            # Fallback to Bedrock Claude for Burmese or other unsupported languages
            language_name = LANGUAGE_NAMES.get(language, language)
            logger.info(json.dumps({
                'message': 'Using Bedrock Claude fallback',
                'assessmentId': assessment_id,
                'languageName': language_name,
            }))
            translated_text = _translate_with_bedrock(transcript_text, language_name)

        # Store translated text in S3
        s3_client.put_object(
            Bucket=BUCKET_NAME,
            Key=translated_key,
            Body=translated_text.encode('utf-8'),
            ContentType='text/plain',
        )

        logger.info(json.dumps({
            'message': 'Translation complete',
            'assessmentId': assessment_id,
            'translatedS3Key': translated_key,
        }))

        # Update status to translated
        table = dynamodb.Table(ASSESSMENTS_TABLE)
        table.update_item(
            Key={'assessmentId': assessment_id},
            UpdateExpression='SET #s = :s',
            ExpressionAttributeNames={'#s': 'status'},
            ExpressionAttributeValues={':s': 'translated'},
        )

        return {
            'assessmentId': assessment_id,
            'translatedS3Key': translated_key,
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Translation failed', 'error': str(e)}))
        raise
