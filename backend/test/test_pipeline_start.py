"""Offline tests for POST /pipeline/start (idempotent pipeline start)."""
import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import MagicMock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'lambda' / '_common' / 'python'))

sys.modules.setdefault('boto3', MagicMock())
sys.modules.setdefault('botocore', types.ModuleType('botocore'))
class _ClientError(Exception):
    def __init__(self, response, operation=''):
        super().__init__(operation)
        self.response = response


sys.modules.setdefault('botocore.exceptions', types.SimpleNamespace(ClientError=_ClientError))
sys.modules.setdefault('botocore.config', types.SimpleNamespace(Config=MagicMock()))

RECORDING_ID = '8ccfe99c-189b-40f4-aec3-46ff81af6d1d'
SM_ARN = 'arn:aws:states:us-east-1:123456789012:stateMachine:AcornPipeline'


class _AlreadyExists(Exception):
    pass


def load_upload_validator():
    spec = importlib.util.spec_from_file_location('upload_validator', ROOT / 'lambda' / 'upload-validator' / 'handler.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.STATE_MACHINE_ARN = SM_ARN
    module.dynamodb = MagicMock()
    module.dynamodb.Table.return_value.get_item.return_value = {'Item': {'assessmentId': RECORDING_ID}}
    module.s3_client = MagicMock()
    module.s3_client.head_object.return_value = {'ContentLength': 1024}
    module.sfn_client = MagicMock()
    module.sfn_client.exceptions.ExecutionAlreadyExists = _AlreadyExists
    return module


def start_event(body, signed_in=True):
    claims = {'sub': 'user-1', 'email': 'a@example.org'} if signed_in else {}
    return {
        'httpMethod': 'POST',
        'resource': '/pipeline/start',
        'headers': {'origin': 'http://localhost:3000'},
        'requestContext': {'authorizer': {'claims': claims}},
        'body': json.dumps(body),
    }


class PipelineStartTests(unittest.TestCase):
    def setUp(self):
        self.uv = load_upload_validator()

    def test_starts_execution_named_after_the_recording(self):
        self.uv.sfn_client.start_execution.return_value = {
            'executionArn': 'arn:exec', 'startDate': datetime(2026, 11, 13, tzinfo=timezone.utc)}
        response = self.uv.lambda_handler(start_event({'assessmentId': RECORDING_ID}), None)
        self.assertEqual(response['statusCode'], 200)
        kwargs = self.uv.sfn_client.start_execution.call_args.kwargs
        self.assertEqual(kwargs['name'], RECORDING_ID)
        self.assertEqual(json.loads(kwargs['input']), {'assessmentId': RECORDING_ID})

    def test_repeat_start_returns_the_existing_execution(self):
        self.uv.sfn_client.start_execution.side_effect = _AlreadyExists()
        response = self.uv.lambda_handler(start_event({'assessmentId': RECORDING_ID}), None)
        self.assertEqual(response['statusCode'], 200)
        body = json.loads(response['body'])
        self.assertTrue(body['alreadyStarted'])
        self.assertEqual(body['executionArn'], f'arn:aws:states:us-east-1:123456789012:execution:AcornPipeline:{RECORDING_ID}')

    def test_refuses_to_start_when_the_audio_never_arrived(self):
        self.uv.s3_client.head_object.side_effect = self.uv.ClientError({'Error': {'Code': '404'}}, 'HeadObject')
        response = self.uv.lambda_handler(start_event({'assessmentId': RECORDING_ID}), None)
        self.assertEqual(response['statusCode'], 409)
        self.uv.sfn_client.start_execution.assert_not_called()

    def test_refuses_an_oversized_upload_and_deletes_it(self):
        self.uv.s3_client.head_object.return_value = {'ContentLength': self.uv.MAX_UPLOAD_SIZE_BYTES + 1}
        response = self.uv.lambda_handler(start_event({'assessmentId': RECORDING_ID}), None)
        self.assertEqual(response['statusCode'], 400)
        self.uv.s3_client.delete_object.assert_called_once()
        self.uv.sfn_client.start_execution.assert_not_called()

    def test_rejects_invalid_id_unknown_recording_and_anonymous_callers(self):
        self.assertEqual(self.uv.lambda_handler(start_event({'assessmentId': 'x"; drop'}), None)['statusCode'], 400)
        self.uv.dynamodb.Table.return_value.get_item.return_value = {}
        self.assertEqual(self.uv.lambda_handler(start_event({'assessmentId': RECORDING_ID}), None)['statusCode'], 404)
        self.assertEqual(self.uv.lambda_handler(start_event({'assessmentId': RECORDING_ID}, signed_in=False), None)['statusCode'], 401)
        self.uv.sfn_client.start_execution.assert_not_called()


if __name__ == '__main__':
    unittest.main()
