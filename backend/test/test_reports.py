"""Offline tests for report filters and upload-batch report generation."""
import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'lambda' / '_common' / 'python'))
sys.path.insert(0, str(ROOT / 'lambda' / 'report-generator'))  


class _ClientError(Exception):
    def __init__(self, response, operation=''):
        super().__init__(operation)
        self.response = response


sys.modules.setdefault('boto3', MagicMock())
sys.modules.setdefault('botocore', types.ModuleType('botocore'))
sys.modules.setdefault('botocore.exceptions', types.SimpleNamespace(ClientError=_ClientError))
sys.modules.setdefault('botocore.config', types.SimpleNamespace(Config=MagicMock()))


def load_report_generator():
    spec = importlib.util.spec_from_file_location('report_generator', ROOT / 'lambda' / 'report-generator' / 'handler.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.dynamodb = MagicMock()
    module.s3_client = MagicMock()
    return module


def conditional_failure(module):
    return module.ClientError({'Error': {'Code': 'ConditionalCheckFailedException'}}, 'UpdateItem')


class FilterTests(unittest.TestCase):
    def setUp(self):
        self.rg = load_report_generator()

    def test_parse_filters_normalises_locations(self):
        filters = self.rg.parse_filters({'locations': [' Gulu ', 'kampala', 'GULU', ''], 'dateFrom': '2026-01-01'})
        self.assertEqual(filters, {'locations': ['Gulu', 'kampala'], 'dateFrom': '2026-01-01', 'dateTo': ''})

    def test_parse_filters_accepts_legacy_location(self):
        self.assertEqual(self.rg.parse_filters({'location': 'Goma'})['locations'], ['Goma'])

    def test_parse_filters_rejects_bad_dates(self):
        with self.assertRaises(ValueError):
            self.rg.parse_filters({'dateFrom': '01/02/2026'})
        with self.assertRaises(ValueError):
            self.rg.parse_filters({'dateFrom': '2026-03-01', 'dateTo': '2026-02-01'})
        with self.assertRaises(ValueError):
            self.rg.parse_filters({'locations': 'Gulu'})

    def test_scope_key_is_stable_and_all_scope_continues_program_versions(self):
        empty = self.rg.parse_filters({})
        self.assertTrue(self.rg.is_all_scope(empty))
        self.assertEqual(self.rg.scope_key(empty), 'program')
        a = self.rg.parse_filters({'locations': ['Gulu', 'Kampala'], 'dateTo': '2026-03-31'})
        b = self.rg.parse_filters({'locations': ['kampala', 'gulu'], 'dateTo': '2026-03-31'})
        c = self.rg.parse_filters({'locations': ['Gulu'], 'dateTo': '2026-03-31'})
        self.assertEqual(self.rg.scope_key(a), self.rg.scope_key(b))
        self.assertNotEqual(self.rg.scope_key(a), self.rg.scope_key(c))

    def test_scope_label(self):
        self.assertEqual(self.rg.scope_label(self.rg.parse_filters({})), 'All locations')
        label = self.rg.scope_label(self.rg.parse_filters(
            {'locations': ['Gulu', 'Arua'], 'dateFrom': '2026-01-01', 'dateTo': '2026-03-31'}))
        self.assertEqual(label, 'Arua, Gulu · 01 Jan 2026 – 31 Mar 2026')

    def test_matches_filters_uses_detected_location_and_upload_date(self):
        filters = self.rg.parse_filters({'locations': ['Gulu'], 'dateFrom': '2026-01-01', 'dateTo': '2026-01-31'})
        detected = {'status': 'extracted', 'location': '', 'extractedLocation': 'gulu', 'createdAt': '2026-01-15T09:00:00Z'}
        uploaded_after = {'status': 'reported', 'location': 'Gulu', 'createdAt': '2026-02-01T09:00:00Z'}
        # The interview date is ignored by filters: uploaded in range, interviewed before it
        interviewed_earlier = {'status': 'reported', 'location': 'Gulu', 'date': '2025-12-01', 'createdAt': '2026-01-20T10:00:00Z'}
        self.assertTrue(self.rg.matches_filters(detected, filters))
        self.assertFalse(self.rg.matches_filters(uploaded_after, filters))
        self.assertTrue(self.rg.matches_filters(interviewed_earlier, filters))

    def test_unknown_location_only_after_processing(self):
        self.assertEqual(self.rg.recording_location({'status': 'extracted'}), 'Unknown location')
        self.assertEqual(self.rg.recording_location({'status': 'transcribing'}), '')

    def test_legacy_location_report_view(self):
        view = self.rg.report_view({'reportId': 'r1', 'programId': 'p', 'scope': 'location', 'location': 'Goma', 'version': 2})
        self.assertEqual(view['scope'], 'filtered')
        self.assertEqual(view['scopeLabel'], 'Goma')
        self.assertEqual(view['filters']['locations'], ['Goma'])


class AllReportsRouteTests(unittest.TestCase):
    """GET /reports uses a scoped Query when filtered by program, a Scan only otherwise."""

    def setUp(self):
        self.rg = load_report_generator()

    def test_programid_filter_queries_instead_of_scanning(self):
        event = {'httpMethod': 'GET', 'resource': '/reports', 'queryStringParameters': {'programId': 'p1'}}
        with patch.object(self.rg, '_query_reports', return_value=[]) as query, \
             patch.object(self.rg, '_scan_reports') as scan:
            self.rg._handle_api(event)
        query.assert_called_once_with('p1')
        scan.assert_not_called()

    def test_no_filter_scans_every_program(self):
        event = {'httpMethod': 'GET', 'resource': '/reports', 'queryStringParameters': None}
        with patch.object(self.rg, '_query_reports') as query, \
             patch.object(self.rg, '_scan_reports', return_value=[]) as scan:
            self.rg._handle_api(event)
        scan.assert_called_once()
        query.assert_not_called()


class BatchTests(unittest.TestCase):
    def setUp(self):
        self.rg = load_report_generator()
        self.tables = {'assessments': MagicMock(), 'programs': MagicMock()}
        self.rg.ASSESSMENTS_TABLE = 'assessments'
        self.rg.PROGRAMS_TABLE = 'programs'
        self.rg.dynamodb.Table.side_effect = lambda name: self.tables[name]

    def test_waiting_batch_does_not_generate(self):
        self.tables['programs'].update_item.side_effect = [None, conditional_failure(self.rg)]
        with patch.object(self.rg, 'generate_report') as generate:
            result = self.rg.record_batch_finish({'assessmentId': 'a1', 'programId': 'p', 'batchId': 'b1'}, 'processed')
        self.assertTrue(result['waiting'])
        generate.assert_not_called()

    def test_last_recording_generates_one_report_with_failed_files(self):
        claimed = {'Attributes': {'expected': 3, 'finished': 3, 'failedFiles': {'bad.mp3'}, 'uploadedBy': 'Test User'}}
        self.tables['programs'].update_item.side_effect = [None, claimed, None]
        with patch.object(self.rg, 'generate_report', return_value={'id': 'r1', 'version': 4}) as generate:
            result = self.rg.record_batch_finish({'assessmentId': 'a3', 'programId': 'p', 'batchId': 'b1', 'fileName': 'bad.mp3'}, 'failed')
        self.assertEqual(result['reportId'], 'r1')
        generate.assert_called_once()
        batch = generate.call_args.kwargs['batch']
        self.assertEqual(batch['expected'], 3)
        self.assertEqual(batch['failedFiles'], ['bad.mp3'])
        add_call = self.tables['programs'].update_item.call_args_list[0].kwargs
        self.assertIn('failedFiles', add_call['UpdateExpression'])

    def test_retried_recording_is_not_counted_twice(self):
        self.tables['assessments'].update_item.side_effect = conditional_failure(self.rg)
        self.tables['programs'].update_item.side_effect = conditional_failure(self.rg)
        result = self.rg.record_batch_finish({'assessmentId': 'a1', 'programId': 'p', 'batchId': 'b1'}, 'processed')
        self.assertTrue(result['waiting'])
        # Only the claim attempt hit the batch item — no second ADD finished
        self.assertEqual(self.tables['programs'].update_item.call_count, 1)

    def test_claim_released_when_generation_fails(self):
        claimed = {'Attributes': {'expected': 1, 'finished': 1}}
        self.tables['programs'].update_item.side_effect = [claimed, None]
        with patch.object(self.rg, 'generate_report', side_effect=RuntimeError('s3 down')):
            with self.assertRaises(RuntimeError):
                self.rg._generate_if_batch_complete('p', 'b1')
        self.assertEqual(self.tables['programs'].update_item.call_args.kwargs['UpdateExpression'], 'REMOVE claimedAt')

    def test_pipeline_without_batch_reports_immediately(self):
        self.tables['assessments'].get_item.return_value = {'Item': {'assessmentId': 'a1', 'programId': 'p'}}
        with patch.object(self.rg, 'generate_report', return_value={'id': 'r9', 'version': 1}) as generate:
            result = self.rg.lambda_handler({'assessmentId': 'a1'}, None)
        generate.assert_called_once()
        self.assertEqual(result['reportId'], 'r9')


class AnalysisViewTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('program_manager', ROOT / 'lambda' / 'program-manager' / 'handler.py')
        self.pm = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.pm)

    def test_shapes_extractor_output_and_redaction_counts(self):
        item = {'assessmentId': 'a1', 'piiCount': 14, 'redactionCounts': {'comprehendPii': 7, 'regex': 1}}
        extracted = {
            'summary': 'Broken borehole.', 'location': 'La Guajira',
            'needs': [{'category': 'water', 'severity': 'high', 'description': 'No water', 'quote': '"It broke."'}, 'junk'],
            'keyQuotes': ['q1', {'bad': 1}], 'demographics': {'children': 3, 'women': 'many'},
        }
        view = self.pm.analysis_view(item, extracted)
        self.assertTrue(view['available'])
        self.assertEqual(view['needs'], [{'category': 'water', 'severity': 'high', 'description': 'No water',
                                          'affectedPopulation': '', 'quote': '"It broke."'}])
        self.assertEqual(view['keyQuotes'], ['q1'])
        self.assertEqual(view['demographics'], {'children': 3})
        self.assertEqual(view['redaction'], {'total': 14, 'checks': {'comprehendPii': 7, 'regex': 1}})

    def test_not_extracted_yet(self):
        view = self.pm.analysis_view({'assessmentId': 'a1'}, None)
        self.assertFalse(view['available'])
        self.assertEqual(view['needs'], [])


if __name__ == '__main__':
    unittest.main()
