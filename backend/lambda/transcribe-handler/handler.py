"""Transcribe Handler Lambda — processes completed transcription results."""

import json
import logging
import os

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
ALLOWED_ORIGINS = os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000')

transcribe_client = boto3.client('transcribe')
s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')

CORS_HEADERS = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.split(',')[0] if ALLOWED_ORIGINS else '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'OPTIONS,POST,GET',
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


def _parse_speaker_segments(transcript_data):
    """Parse AWS Transcribe speaker labels into readable speaker-diarized text."""
    try:
        items = transcript_data.get('results', {}).get('items', [])
        speaker_labels = transcript_data.get('results', {}).get('speaker_labels', {})
        segments = speaker_labels.get('segments', [])

        if not segments:
            return ''

        # Build a mapping of item start_time -> speaker_label from segments
        time_to_speaker = {}
        for segment in segments:
            speaker_label = segment.get('speaker_label', '')
            for seg_item in segment.get('items', []):
                start_time = seg_item.get('start_time', '')
                if start_time:
                    time_to_speaker[start_time] = speaker_label

        # Group consecutive words by speaker
        lines = []
        current_speaker = None
        current_words = []

        for item in items:
            item_type = item.get('type', '')
            content = item.get('alternatives', [{}])[0].get('content', '')
            start_time = item.get('start_time', '')

            speaker = time_to_speaker.get(start_time, current_speaker)

            if item_type == 'punctuation':
                # Append punctuation to current words without space
                if current_words:
                    current_words[-1] = current_words[-1] + content
                continue

            if speaker != current_speaker and current_speaker is not None:
                # Speaker changed — flush current line
                lines.append(f'{current_speaker}: {" ".join(current_words)}')
                current_words = []

            current_speaker = speaker
            current_words.append(content)

        # Flush remaining words
        if current_words and current_speaker:
            lines.append(f'{current_speaker}: {" ".join(current_words)}')

        return '\n'.join(lines)
    except (KeyError, IndexError, TypeError) as e:
        logger.warning(json.dumps({'message': 'Speaker diarization parsing failed', 'error': str(e)}))
        return ''


def lambda_handler(event, context):
    """Process completed AWS Transcribe job results."""
    logger.info(json.dumps({'message': 'Transcribe handler invoked', 'event_keys': list(event.keys())}))

    try:
        assessment_id = _extract_assessment_id(event)
        transcription_job_name = event.get('transcriptionJobName', '')

        if not assessment_id or not transcription_job_name:
            logger.error(json.dumps({'message': 'Missing assessmentId or transcriptionJobName'}))
            raise ValueError('Missing assessmentId or transcriptionJobName')

        logger.info(json.dumps({
            'message': 'Checking transcription job status',
            'assessmentId': assessment_id,
            'jobName': transcription_job_name,
        }))

        # Check transcription job status
        job_response = transcribe_client.get_transcription_job(
            TranscriptionJobName=transcription_job_name,
        )
        job_status = job_response['TranscriptionJob']['TranscriptionJobStatus']

        if job_status == 'FAILED':
            failure_reason = job_response['TranscriptionJob'].get('FailureReason', 'Unknown')
            logger.error(json.dumps({
                'message': 'Transcription job failed',
                'assessmentId': assessment_id,
                'reason': failure_reason,
            }))
            raise RuntimeError(f'Transcription job failed: {failure_reason}')

        if job_status == 'IN_PROGRESS':
            logger.info(json.dumps({
                'message': 'Transcription still in progress',
                'assessmentId': assessment_id,
            }))
            raise RuntimeError('Transcription still in progress')

        # Job completed — read transcript from S3
        transcript_key = f'work/{assessment_id}/transcript.json'
        logger.info(json.dumps({
            'message': 'Reading transcript from S3',
            'assessmentId': assessment_id,
            'key': transcript_key,
        }))

        transcript_obj = s3_client.get_object(Bucket=BUCKET_NAME, Key=transcript_key)
        transcript_data = json.loads(transcript_obj['Body'].read().decode('utf-8'))

        # Extract full transcript
        full_transcript = transcript_data['results']['transcripts'][0]['transcript']

        # Parse speaker-diarized segments
        speaker_text = _parse_speaker_segments(transcript_data)

        # Use speaker-diarized version as processed transcript, fall back to full transcript
        processed_transcript = speaker_text if speaker_text else full_transcript

        # Write processed transcript to S3
        processed_key = f'work/{assessment_id}/processed-transcript.txt'
        s3_client.put_object(
            Bucket=BUCKET_NAME,
            Key=processed_key,
            Body=processed_transcript.encode('utf-8'),
            ContentType='text/plain',
        )

        logger.info(json.dumps({
            'message': 'Processed transcript stored',
            'assessmentId': assessment_id,
            'key': processed_key,
        }))

        # Read language from DynamoDB assessment record
        table = dynamodb.Table(ASSESSMENTS_TABLE)
        response = table.get_item(Key={'assessmentId': assessment_id})
        item = response.get('Item', {})
        language = item.get('language', '')

        # Update status to transcribed
        table.update_item(
            Key={'assessmentId': assessment_id},
            UpdateExpression='SET #s = :s',
            ExpressionAttributeNames={'#s': 'status'},
            ExpressionAttributeValues={':s': 'transcribed'},
        )

        return {
            'assessmentId': assessment_id,
            'transcriptS3Key': f'work/{assessment_id}/processed-transcript.txt',
            'language': language,
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Transcribe handling failed', 'error': str(e)}))
        raise
