"""Offline regression tests: no AWS credentials, SDK, or network required."""
import importlib.util
import io
import json
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import MagicMock

ROOT = Path(__file__).resolve().parents[1]
# Handlers import `common` from the Lambda layer; make it importable locally.
sys.path.insert(0, str(ROOT / 'lambda' / '_common' / 'python'))
sys.path.insert(0, str(ROOT / 'lambda' / 'transcribe-handler'))


class ClientError(Exception):
    def __init__(self, response, operation=''):
        self.response = response
sys.modules['boto3'] = MagicMock()
sys.modules['botocore'] = types.ModuleType('botocore')
sys.modules['botocore.exceptions'] = types.SimpleNamespace(ClientError=ClientError)
sys.modules['botocore.config'] = types.SimpleNamespace(Config=MagicMock())

def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'lambda' / name / 'handler.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.BUCKET_NAME = 'private-audio-bucket'
    module.dynamodb = MagicMock()
    module.s3_client = MagicMock()
    module.transcribe_client = MagicMock()
    return module

class TranscriptionTests(unittest.TestCase):
    def setUp(self):
        self.starter = load('transcribe-starter')
        self.handler = load('transcribe-handler')
        self.table = self.starter.dynamodb.Table.return_value
        self.table.get_item.return_value = {'Item': {'s3Key': 'raw/abc/voice #1.mp3', 'language': ''}}

    def test_exact_key_checked_and_uri_encoded(self):
        self.starter.lambda_handler({'assessmentId': 'abc'}, None)
        self.starter.s3_client.head_object.assert_called_once_with(Bucket='private-audio-bucket', Key='raw/abc/voice #1.mp3')
        args = self.starter.transcribe_client.start_transcription_job.call_args.kwargs
        self.assertEqual(args['Media']['MediaFileUri'], 's3://private-audio-bucket/raw/abc/voice%20%231.mp3')
        self.assertTrue(args['IdentifyLanguage'])
        self.assertEqual(args['TranscriptionJobName'], 'acorn-abc')

    def test_missing_or_foreign_key_never_submitted(self):
        for item in ({}, {'s3Key': 'raw/other/audio.mp3'}):
            self.table.get_item.return_value = {'Item': item}
            with self.assertRaises(ValueError):
                self.starter.lambda_handler({'assessmentId': 'abc'}, None)
        self.starter.transcribe_client.start_transcription_job.assert_not_called()

    def test_missing_object_stops_submission(self):
        self.starter.s3_client.head_object.side_effect = ClientError({'Error': {'Code': '404'}})
        with self.assertRaises(ClientError):
            self.starter.lambda_handler({'assessmentId': 'abc'}, None)
        self.starter.transcribe_client.start_transcription_job.assert_not_called()

    def test_conflict_reuses_same_media(self):
        self.starter.transcribe_client.start_transcription_job.side_effect = ClientError({'Error': {'Code': 'ConflictException'}})
        self.starter.transcribe_client.get_transcription_job.return_value = {'TranscriptionJob': {'Media': {'MediaFileUri': 's3://private-audio-bucket/raw/abc/voice%20%231.mp3'}}}
        result = self.starter.lambda_handler({'assessmentId': 'abc'}, None)
        self.assertEqual(result['transcriptionJobName'], 'acorn-abc')

    def test_queued_and_running_return_without_s3_reads(self):
        for status in ('QUEUED', 'IN_PROGRESS'):
            self.handler.transcribe_client.get_transcription_job.return_value = {'TranscriptionJob': {'TranscriptionJobStatus': status}}
            result = self.handler.lambda_handler({'assessmentId': 'abc', 'transcriptionJobName': 'acorn-abc'}, None)
            self.assertEqual(result['status'], 'transcribing')
        self.handler.s3_client.get_object.assert_not_called()

    def test_failed_job_never_reads_transcript(self):
        self.handler.transcribe_client.get_transcription_job.return_value = {'TranscriptionJob': {'TranscriptionJobStatus': 'FAILED', 'FailureReason': 'unsupported audio'}}
        with self.assertRaisesRegex(self.handler.UnreliableTranscriptError, 'unsupported audio'):
            self.handler.lambda_handler({'assessmentId': 'abc', 'transcriptionJobName': 'acorn-abc'}, None)
        self.handler.s3_client.get_object.assert_not_called()

    def test_completed_job_passes_detected_language(self):
        self.handler.transcribe_client.get_transcription_job.return_value = {'TranscriptionJob': {'TranscriptionJobStatus': 'COMPLETED', 'LanguageCode': 'fr-FR'}}
        self.handler.dynamodb.Table.return_value.get_item.return_value = {'Item': {'language': ''}}
        self.handler.s3_client.get_object.return_value = {'Body': io.BytesIO(json.dumps({'results': {'transcripts': [{'transcript': 'bonjour'}]}}).encode())}
        result = self.handler.lambda_handler({'assessmentId': 'abc', 'transcriptionJobName': 'acorn-abc'}, None)
        self.assertEqual(result['language'], 'fr-FR')
        self.assertEqual(result['status'], 'transcribed')

    def test_upload_rejects_path_names(self):
        upload = load('upload-validator')
        signed_in = {'authorizer': {'claims': {'sub': 'u-1', 'email': 'a@example.org'}}}
        result = upload.lambda_handler({'body': json.dumps({'fileName': '../audio.mp3'}), 'requestContext': signed_in}, None)
        self.assertEqual(result['statusCode'], 400)
        upload.s3_client.generate_presigned_url.assert_not_called()

if __name__ == '__main__':
    unittest.main()
