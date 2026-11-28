"""Translator Lambda — AWS Translate, with Claude for languages it does not support and when it fails."""

import os
from concurrent.futures import ThreadPoolExecutor

import boto3
from botocore.config import Config

from common import (
    DEFAULT_CLAUDE_MODEL_ID,
    converse_text,
    log_error,
    log_info,
    log_warning,
    read_s3_text,
    require_assessment_id,
    set_assessment_status,
    split_text,
    write_s3_text,
)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
CLAUDE_MODEL_ID = os.environ.get('CLAUDE_MODEL_ID', DEFAULT_CLAUDE_MODEL_ID)

s3_client = boto3.client('s3')
translate_client = boto3.client('translate')
# Long replies need more than the default 60s read timeout; adaptive retries absorb throttling
bedrock_client = boto3.client('bedrock-runtime', config=Config(
    retries={'max_attempts': 8, 'mode': 'adaptive'}, read_timeout=300, connect_timeout=10))
dynamodb = boto3.resource('dynamodb')

# Transcribe language code -> AWS Translate source code
AWS_TRANSLATE_LANGS = {
    'fr-FR': 'fr',
    'es-US': 'es',
    'sw-KE': 'sw',
    'ar-AE': 'ar',
}

# Languages AWS Translate can't handle well -> name used in the Claude prompt
LANGUAGE_NAMES = {
    'fr-FR': 'French',
    'es-US': 'Spanish',
    'sw-KE': 'Swahili',
    'ar-AE': 'Arabic',
    'my-MM': 'Burmese',
    'ku': 'Kurdish',
}

TRANSLATE_MAX_BYTES = 5000
# Claude translates a long transcript in pieces, so no reply can reach the output limit
CLAUDE_PIECE_CHARS = 6_000
CLAUDE_MAX_TOKENS = 8_000
MAX_PARALLEL_CALLS = 4


def _chunk_text(text, max_bytes=TRANSLATE_MAX_BYTES):
    """Split text into <= max_bytes UTF-8 chunks, preferring newline/space boundaries."""
    chunks = []
    encoded = text.encode('utf-8')
    start = 0
    while start < len(encoded):
        end = min(start + max_bytes, len(encoded))
        if end < len(encoded):
            split_pos = encoded.rfind(b'\n', start, end)
            if split_pos == -1:
                split_pos = encoded.rfind(b' ', start, end)
            if split_pos > start:
                end = split_pos + 1
        chunks.append(encoded[start:end].decode('utf-8', errors='replace'))
        start = end
    return chunks


def _translate_with_aws(text, source_lang):
    return ''.join(
        translate_client.translate_text(Text=chunk, SourceLanguageCode=source_lang, TargetLanguageCode='en')['TranslatedText']
        for chunk in _chunk_text(text)
    )


def _translate_with_claude(text, language_name):
    def translate(piece):
        if not piece.strip():
            return ''
        prompt = (
            f'Translate the following {language_name} text to English. '
            f'Preserve speaker labels. Only output the translation, nothing else.\n\n{piece}'
        )
        return converse_text(bedrock_client, CLAUDE_MODEL_ID, prompt, max_tokens=CLAUDE_MAX_TOKENS).strip()

    with ThreadPoolExecutor(max_workers=MAX_PARALLEL_CALLS) as pool:
        return '\n'.join(pool.map(translate, split_text(text, CLAUDE_PIECE_CHARS)))


def lambda_handler(event, context):
    """Translate the processed transcript to English and store it in S3."""
    try:
        assessment_id = require_assessment_id(event)
        transcript_key = event.get('transcriptS3Key', '')
        language = event.get('language', '')
        log_info('Starting translation', assessmentId=assessment_id, language=language, transcriptS3Key=transcript_key)

        text = read_s3_text(s3_client, BUCKET_NAME, transcript_key)

        if language.startswith('en'):
            method = 'none'
            translated = text
        elif language in AWS_TRANSLATE_LANGS:
            method = 'aws-translate'
            try:
                translated = _translate_with_aws(text, AWS_TRANSLATE_LANGS[language])
            except Exception as err:
                log_warning('AWS Translate failed; using Claude', assessmentId=assessment_id, error=str(err))
                method = 'claude-fallback'
                translated = _translate_with_claude(text, LANGUAGE_NAMES.get(language, language))
        else:
            method = 'claude'
            translated = _translate_with_claude(text, LANGUAGE_NAMES.get(language, language))

        translated_key = f'work/{assessment_id}/translated.txt'
        write_s3_text(s3_client, BUCKET_NAME, translated_key, translated)
        set_assessment_status(dynamodb.Table(ASSESSMENTS_TABLE), assessment_id, 'translated')

        log_info('Translation complete', assessmentId=assessment_id, method=method, translatedS3Key=translated_key)
        return {'assessmentId': assessment_id, 'translatedS3Key': translated_key}
    except Exception as e:
        log_error('Translation failed', error=str(e))
        raise
