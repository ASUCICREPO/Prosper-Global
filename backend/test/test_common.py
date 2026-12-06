"""Unit tests for the shared Lambda layer (lambda/_common/python/common.py)
and the status stage derivation. No AWS credentials or network required."""
import decimal
import importlib.util
import json
import os
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import MagicMock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'lambda' / '_common' / 'python'))
sys.path.insert(0, str(ROOT / 'lambda' / 'report-generator'))  # writer.py, render.py
os.environ['ALLOWED_ORIGINS'] = 'http://localhost:3000,https://app.example.com'

sys.modules.setdefault('boto3', MagicMock())
sys.modules.setdefault('botocore', types.ModuleType('botocore'))
sys.modules.setdefault('botocore.config', types.SimpleNamespace(Config=MagicMock()))

import common  # noqa: E402

importlib.reload(common)  # pick up ALLOWED_ORIGINS set above


def load_handler(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), ROOT / 'lambda' / name / 'handler.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ExtractAssessmentIdTests(unittest.TestCase):
    def test_sources(self):
        self.assertEqual(common.extract_assessment_id({'assessmentId': 'a1'}), 'a1')
        self.assertEqual(common.extract_assessment_id({'body': json.dumps({'assessmentId': 'a2'})}), 'a2')
        self.assertEqual(common.extract_assessment_id({'body': {'assessmentId': 'a3'}}), 'a3')

    def test_missing(self):
        for event in ({}, {'body': 'not json'}, {'body': '{}'}, None):
            self.assertIsNone(common.extract_assessment_id(event))
        with self.assertRaises(ValueError):
            common.require_assessment_id({})


class ModelJsonTests(unittest.TestCase):
    def test_plain_and_fenced(self):
        self.assertEqual(common.parse_model_json('{"a": 1}'), {'a': 1})
        self.assertEqual(common.parse_model_json('```json\n{"a": 1}\n```'), {'a': 1})
        self.assertEqual(common.parse_model_json('  ```\n[1, 2]\n```  '), [1, 2])

    def test_invalid_raises(self):
        with self.assertRaises(json.JSONDecodeError):
            common.parse_model_json('not json')

    def test_converse_text(self):
        client = MagicMock()
        client.converse.return_value = {'output': {'message': {'content': [{'text': 'hi'}]}}}
        self.assertEqual(common.converse_text(client, 'model-x', 'prompt', max_tokens=10), 'hi')
        kwargs = client.converse.call_args.kwargs
        self.assertEqual(kwargs['modelId'], 'model-x')
        self.assertEqual(kwargs['inferenceConfig'], {'maxTokens': 10, 'temperature': 0})


class ResponseTests(unittest.TestCase):
    def test_cors_echoes_allowed_origin_only(self):
        allowed = {'headers': {'origin': 'https://app.example.com'}}
        other = {'headers': {'Origin': 'https://evil.example'}}
        self.assertEqual(common.get_cors_origin(allowed), 'https://app.example.com')
        self.assertEqual(common.get_cors_origin(other), 'http://localhost:3000')
        self.assertEqual(common.get_cors_origin(None), 'http://localhost:3000')

    def test_json_and_html_bodies(self):
        res = common.create_response(200, {'n': decimal.Decimal('3'), 'f': decimal.Decimal('1.5')})
        self.assertEqual(json.loads(res['body']), {'n': 3, 'f': 1.5})
        self.assertEqual(res['headers']['Content-Type'], 'application/json')
        html = common.create_response(200, '<p>x</p>', content_type='text/html')
        self.assertEqual(html['body'], '<p>x</p>')
        self.assertEqual(common.error_response(404, 'nope')['statusCode'], 404)


class StatusUpdateTests(unittest.TestCase):
    def test_extra_fields_are_aliased(self):
        table = MagicMock()
        common.set_assessment_status(table, 'a1', 'reported', reportId='r1', reportedAt='t')
        kwargs = table.update_item.call_args.kwargs
        self.assertEqual(kwargs['Key'], {'assessmentId': 'a1'})
        self.assertEqual(kwargs['UpdateExpression'], 'SET #s = :s, #a0 = :v0, #a1 = :v1')
        self.assertEqual(kwargs['ExpressionAttributeNames'], {'#s': 'status', '#a0': 'reportId', '#a1': 'reportedAt'})
        self.assertEqual(kwargs['ExpressionAttributeValues'], {':s': 'reported', ':v0': 'r1', ':v1': 't'})


class DeriveStagesTests(unittest.TestCase):
    def states(self, status, failed_after=None):
        return [s['status'] for s in common.derive_stages(status, failed_after)]

    def test_stage_names(self):
        self.assertEqual(common.STAGE_NAMES, ['Upload', 'Transcribe', 'Translate', 'Redact', 'Extract', 'Report'])

    def test_running(self):
        self.assertEqual(self.states('uploaded')[:3], ['complete', 'in-progress', 'pending'])
        self.assertEqual(self.states('transcribing')[:3], ['complete', 'in-progress', 'pending'])
        self.assertEqual(self.states('redacted')[3:6], ['complete', 'in-progress', 'pending'])
        # Extracted = waiting to be included in the program report
        self.assertEqual(self.states('extracted')[4:], ['complete', 'in-progress'])

    def test_reported_is_all_complete(self):
        self.assertEqual(set(self.states('reported')), {'complete'})

    def test_failed_marks_next_stage(self):
        self.assertEqual(self.states('failed', 'transcribed')[:4], ['complete', 'complete', 'failed', 'pending'])
        self.assertEqual(self.states('failed')[:2], ['complete', 'failed'])

    def test_recording_view_prefers_upload_location(self):
        view = common.recording_view({'assessmentId': 'r1', 'location': 'Goma', 'extractedLocation': 'A lake port',
                                      'uploadedBy': 'Jenny', 'status': 'reported'})
        self.assertEqual((view['id'], view['location'], view['uploadedBy']), ('r1', 'Goma', 'Jenny'))
        self.assertEqual(common.recording_view({'assessmentId': 'r2', 'extractedLocation': 'X'})['location'], 'X')


class UploadValidationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.uv = load_handler('upload-validator')

    def body(self, **overrides):
        base = {'fileName': 'a.mp3', 'contentType': 'audio/mpeg', 'programName': 'Eastern Region 2026',
                'metadata': {'location': 'Goma'}}
        base.update(overrides)
        return base

    def test_requires_program_location_optional(self):
        self.assertIsNone(self.uv._validation_error(self.body()))
        self.assertIsNone(self.uv._validation_error(self.body(programName='', programId='prg-x')))
        self.assertIn('programName', self.uv._validation_error(self.body(programName=' ')))
        self.assertIsNone(self.uv._validation_error(self.body(metadata={})))  # Claude detects it
        self.assertIn('audio', self.uv._validation_error(self.body(contentType='video/mp4')))

    def test_batch_id_format(self):
        self.assertIsNone(self.uv._validation_error(self.body(batchId='0b6f6c1e-5a1d-4c55-9a3e-2f4a7d9c1b20')))
        self.assertIn('batchId', self.uv._validation_error(self.body(batchId='../x')))

    def test_file_name_length_is_capped(self):
        self.assertIsNone(self.uv._validation_error(self.body(fileName='a' * 251 + '.mp3')))  # 255 chars total
        self.assertIn('255', self.uv._validation_error(self.body(fileName='a' * 252 + '.mp3')))  # 256 chars

    def test_upload_requires_signed_in_user(self):
        res = self.uv.lambda_handler({'httpMethod': 'POST', 'body': json.dumps(self.body())}, None)
        self.assertEqual(res['statusCode'], 401)

    def test_uploader_comes_from_token_not_body(self):
        self.uv.dynamodb = MagicMock()
        self.uv.s3_client = MagicMock()
        self.uv.s3_client.generate_presigned_url.return_value = 'https://signed'
        self.uv.dynamodb.Table.return_value.put_item.side_effect = None
        self.uv.dynamodb.Table.return_value.query.return_value = {'Items': []}
        body = self.body(metadata={'location': 'Goma', 'uploadedBy': 'Someone Else'})
        event = {
            'httpMethod': 'POST', 'body': json.dumps(body),
            'requestContext': {'authorizer': {'claims': {'sub': 'u-1', 'email': 'jenny@example.org', 'name': 'Jenny'}}},
        }
        res = self.uv.lambda_handler(event, None)
        self.assertEqual(res['statusCode'], 200)
        recording = [c.kwargs['Item'] for c in self.uv.dynamodb.Table.return_value.put_item.call_args_list
                     if 'assessmentId' in c.kwargs['Item']][0]
        self.assertEqual((recording['uploadedBy'], recording['uploadedByEmail'], recording['uploadedBySub']),
                         ('Jenny', 'jenny@example.org', 'u-1'))

    def _upload_event(self, **body_overrides):
        return {
            'httpMethod': 'POST', 'body': json.dumps(self.body(**body_overrides)),
            'requestContext': {'authorizer': {'claims': {'sub': 'u-1', 'email': 'jenny@example.org', 'name': 'Jenny'}}},
        }

    def test_duplicate_file_name_in_same_program_is_rejected(self):
        self.uv.dynamodb = MagicMock()
        self.uv.s3_client = MagicMock()
        self.uv.s3_client.generate_presigned_url.return_value = 'https://signed'
        self.uv.dynamodb.Table.return_value.query.return_value = {'Items': [{'assessmentId': 'existing'}]}
        res = self.uv.lambda_handler(self._upload_event(), None)
        self.assertEqual(res['statusCode'], 409)
        self.assertEqual(json.loads(res['body'])['message'], "A file named 'a.mp3' was already uploaded to this program.")
        recording_puts = [c for c in self.uv.dynamodb.Table.return_value.put_item.call_args_list
                          if 'assessmentId' in c.kwargs['Item']]
        self.assertEqual(recording_puts, [])  # no new recording was written
        self.uv.s3_client.generate_presigned_url.assert_not_called()

    def test_same_file_name_in_different_program_succeeds(self):
        self.uv.dynamodb = MagicMock()
        self.uv.s3_client = MagicMock()
        self.uv.s3_client.generate_presigned_url.return_value = 'https://signed'
        self.uv.dynamodb.Table.return_value.query.return_value = {'Items': []}
        res = self.uv.lambda_handler(self._upload_event(programName='Other Program'), None)
        self.assertEqual(res['statusCode'], 200)

    def test_different_file_name_in_same_program_succeeds(self):
        self.uv.dynamodb = MagicMock()
        self.uv.s3_client = MagicMock()
        self.uv.s3_client.generate_presigned_url.return_value = 'https://signed'
        self.uv.dynamodb.Table.return_value.query.return_value = {'Items': []}
        res = self.uv.lambda_handler(self._upload_event(), None)
        self.assertEqual(res['statusCode'], 200)
        query_call = self.uv.dynamodb.Table.return_value.query.call_args
        self.assertEqual(query_call.kwargs['ExpressionAttributeValues'][':f'], 'a.mp3')
        self.assertIn('ExpressionAttributeValues', query_call.kwargs)

    def test_duplicate_check_is_scoped_to_the_byProgram_index(self):
        self.uv.dynamodb = MagicMock()
        self.uv.s3_client = MagicMock()
        self.uv.s3_client.generate_presigned_url.return_value = 'https://signed'
        self.uv.dynamodb.Table.return_value.query.return_value = {'Items': []}
        self.uv.lambda_handler(self._upload_event(), None)
        query_call = self.uv.dynamodb.Table.return_value.query.call_args
        self.assertEqual(query_call.kwargs['IndexName'], 'byProgram')
        self.assertIn('programId', query_call.kwargs['KeyConditionExpression'])


class CallerTests(unittest.TestCase):
    def test_claims_and_fallbacks(self):
        def event(claims):
            return {'requestContext': {'authorizer': {'claims': claims}}}
        self.assertEqual(common.get_caller(event({'sub': 's', 'email': 'e@x.org', 'name': 'Ann'}))['name'], 'Ann')
        self.assertEqual(common.get_caller(event({'sub': 's', 'email': 'e@x.org'}))['name'], 'e@x.org')
        self.assertEqual(common.get_caller({}), {'sub': '', 'email': '', 'name': ''})


class ReportAggregationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rg = load_handler('report-generator')

    def test_groups_by_upload_location_and_escapes_html(self):
        recs = [
            {'assessmentId': 'a', 'location': 'Goma', 'fileName': 'one.mp3'},
            {'assessmentId': 'b', 'location': 'Goma', 'fileName': 'two.mp3'},
            {'assessmentId': 'c', 'location': 'Bukavu', 'fileName': '<b>x</b>.mp3'},
        ]
        extracted = {
            'a': {'needs': [{'category': 'food', 'severity': 'critical'}], 'urgentIssues': ['No water'],
                  'demographics': {'children': 3}},
            'b': {'needs': [{'category': 'food', 'severity': 'high'}], 'urgentIssues': ['No water']},
            'c': {'needs': [{'category': 'health', 'severity': 'low'}], 'recommendations': ['Mobile clinic']},
        }
        self.rg._load_extracted = lambda rs: [(r, extracted[r['assessmentId']]) for r in rs]
        agg = self.rg._aggregate(recs)
        self.assertEqual(list(agg['locations']), ['Bukavu', 'Goma'])
        self.assertEqual(agg['locations']['Goma']['recordingCount'], 2)
        self.assertEqual(agg['locations']['Goma']['urgentIssues'], ['No water'])  # de-duplicated
        self.assertEqual(agg['overall']['severities']['critical'], 1)
        self.assertEqual(agg['overall']['demographics']['children'], 3)

        # Figures-only rendering (no written analysis)
        html_out = self.rg.render.build_html({'name': 'Q4 <Program>'}, {
            'version': 2, 'scopeLabel': 'All locations', 'reportId': 'r', 'trigger': 'manual',
            'generatedAtLabel': 'now'}, agg, None, self.rg.recording_location, self.rg.recording_date, self.rg.upload_date)
        self.assertIn('Q4 &lt;Program&gt;', html_out)
        self.assertIn('&lt;b&gt;x&lt;/b&gt;.mp3', html_out)
        self.assertNotIn('<b>x</b>', html_out)
        self.assertIn('Mobile clinic', html_out)
        self.assertIn('Consultation report v2', html_out)
        self.assertIn('2 of 3', html_out)  # food raised in 2 of 3 interviews (Figure 1)
        self.assertIn('2 locations (Bukavu; Goma). Each', html_out)

    def test_no_processed_recordings(self):
        self.rg._load_extracted = lambda rs: []
        with self.assertRaises(self.rg.NoRecordingsError):
            self.rg._aggregate([])


class ProgramManagerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pm = load_handler('program-manager')

    def test_program_view_merges_locations_and_counts(self):
        view = self.pm.program_view(
            {'programId': 'prg-1', 'name': 'P', 'locations': {'Goma'}, 'createdAt': 't'},
            [{'location': 'Bukavu', 'status': 'reported', 'createdAt': '2'},
             {'location': 'Goma', 'status': 'failed', 'createdAt': '1'},
             {'location': 'Goma', 'status': 'translated', 'createdAt': '3'}],
        )
        self.assertEqual(view['locations'], ['Bukavu', 'Goma'])
        self.assertEqual((view['recordingCount'], view['processedCount'], view['failedCount'], view['processingCount']), (3, 1, 1, 1))
        self.assertEqual(view['lastUploadAt'], '3')

    def test_list_programs_scans_recordings_once_not_per_program(self):
        programs_table, assessments_table = MagicMock(), MagicMock()
        programs_table.scan.return_value = {'Items': [
            {'programId': 'prg-1', 'sk': 'PROGRAM', 'name': 'A', 'createdAt': '1'},
            {'programId': 'prg-2', 'sk': 'PROGRAM', 'name': 'B', 'createdAt': '2'},
        ]}
        assessments_table.scan.return_value = {'Items': [
            {'programId': 'prg-1', 'status': 'reported', 'createdAt': '1'},
            {'programId': 'prg-2', 'status': 'extracted', 'createdAt': '2'},
            {'programId': 'prg-2', 'status': 'failed', 'createdAt': '3'},
        ]}
        self.pm.PROGRAMS_TABLE = 'programs'
        self.pm.ASSESSMENTS_TABLE = 'assessments'
        self.pm.dynamodb = MagicMock()
        self.pm.dynamodb.Table.side_effect = lambda name: {
            'programs': programs_table, 'assessments': assessments_table,
        }[name]
        res = self.pm.lambda_handler({'httpMethod': 'GET', 'resource': '/programs'}, None)
        body = json.loads(res['body'])
        by_id = {p['id']: p for p in body['programs']}
        self.assertEqual(by_id['prg-1']['recordingCount'], 1)
        self.assertEqual(by_id['prg-2']['recordingCount'], 2)
        # One Scan for every program's recordings, not one Query per program
        self.assertEqual(assessments_table.scan.call_count, 1)

    def test_unknown_route(self):
        # Programs are created by uploads, so POST /programs is no longer a route
        for method in ('POST', 'DELETE'):
            res = self.pm.lambda_handler({'httpMethod': method, 'resource': '/programs'}, None)
            self.assertEqual(res['statusCode'], 404)


class ProgramTagTests(unittest.TestCase):
    def test_same_name_same_program(self):
        ids = {common.program_id_for_name(n) for n in ('Eastern Region 2026', ' eastern region 2026', 'Eastern-Region  2026!')}
        self.assertEqual(ids, {'prg-eastern-region-2026'})
        self.assertNotEqual(common.program_id_for_name('Eastern Region 2027'), 'prg-eastern-region-2026')

    def test_unicode_and_invalid_names(self):
        self.assertEqual(common.program_id_for_name('Évaluation Goma'), 'prg-évaluation-goma')
        with self.assertRaises(ValueError):
            common.program_id_for_name(' !!! ')

    def test_ensure_program_creates_once(self):
        class ConditionalCheckFailed(Exception):
            pass

        table = MagicMock()
        table.meta.client.exceptions.ConditionalCheckFailedException = ConditionalCheckFailed
        self.assertEqual(common.ensure_program(table, 'Q4 Program', 'Jenny'), 'prg-q4-program')
        item = table.put_item.call_args.kwargs['Item']
        self.assertEqual((item['name'], item['createdBy'], item['sk']), ('Q4 Program', 'Jenny', 'PROGRAM'))
        self.assertEqual(table.put_item.call_args.kwargs['ConditionExpression'], 'attribute_not_exists(programId)')

        # Existing program: the conditional put fails and the same id is returned
        table.put_item.side_effect = ConditionalCheckFailed()
        self.assertEqual(common.ensure_program(table, 'q4 program'), 'prg-q4-program')


if __name__ == '__main__':
    unittest.main()
