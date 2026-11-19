"""Offline tests for the AI report engine: writer (map → merge → write, verification),
render (HTML) and the asynchronous generate/build flow in the report generator."""
import importlib.util
import json
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
RG_DIR = ROOT / 'lambda' / 'report-generator'
sys.path.insert(0, str(ROOT / 'lambda' / '_common' / 'python'))
sys.path.insert(0, str(RG_DIR))


class _ClientError(Exception):
    def __init__(self, response, operation=''):
        super().__init__(operation)
        self.response = response


sys.modules.setdefault('boto3', MagicMock())
sys.modules.setdefault('botocore', types.ModuleType('botocore'))
sys.modules.setdefault('botocore.exceptions', types.SimpleNamespace(ClientError=_ClientError))
sys.modules.setdefault('botocore.config', types.SimpleNamespace(Config=MagicMock()))

import render  # noqa: E402
import writer  # noqa: E402


def source(rec_id, location, transcript, quote='We walk four hours for water.'):
    extracted = {'summary': 'Water is scarce.', 'needs': [{'category': 'water', 'severity': 'critical',
                                                           'description': 'No safe water', 'quote': quote}],
                 'keyQuotes': [quote], 'urgentIssues': ['Borehole broken'], 'recommendations': ['Repair borehole']}
    return writer.interview_source(rec_id, location, '2026-11-01', extracted, transcript)


class WriterTests(unittest.TestCase):
    def test_groups_respect_the_budget_and_keep_every_interview(self):
        sources = [source(f'r{i}', 'Gulu', 'x' * 5000) for i in range(10)]
        groups = writer.group_sources(sources, budget=12_000)
        self.assertGreater(len(groups), 1)
        self.assertEqual(sum(len(g) for g in groups), 10)
        self.assertTrue(all(sum(len(writer._source_xml(s)) for s in g) <= 12_000 or len(g) == 1 for g in groups))

    def test_long_transcripts_are_cut_but_verification_uses_the_full_text(self):
        long_text = 'a ' * 20_000 + 'the last sentence of the interview is here'
        src = source('r1', 'Gulu', long_text)
        self.assertTrue(src['truncated'])
        self.assertLessEqual(len(src['transcript']), writer.MAX_TRANSCRIPT_CHARS)
        verifier = writer.Verifier([src], ['Gulu'])
        self.assertIsNotNone(verifier.quote({'quote': 'the last sentence of the interview is here', 'recordingId': 'r1'}))

    def test_verifier_keeps_verbatim_quotes_fixes_citations_and_drops_invented_ones(self):
        sources = [source('r1', 'Gulu', 'Mother: We walk four hours for water every day.'),
                   source('r2', 'Arua', 'The clinic closed in March, so children go without medicine.')]
        v = writer.Verifier(sources, ['Gulu', 'Arua'])
        self.assertEqual(v.quote({'quote': '“The clinic closed in March”', 'recordingId': 'r1'}),
                         {'quote': 'The clinic closed in March', 'recordingId': 'r2'})  # citation corrected
        self.assertIsNone(v.quote({'quote': 'Everyone here has malaria and nobody helps', 'recordingId': 'r1'}))
        self.assertIsNone(v.quote({'quote': 'short', 'recordingId': 'r1'}))
        self.assertEqual((v.quotes_checked, v.quotes_removed), (2, 1))
        self.assertEqual(v.ids_of(['r2', 'ghost', 'r2']), ['r2'])
        self.assertEqual(v.locations_of(['gulu', 'Paris']), ['Gulu'])

    def test_clean_report_drops_unknown_values(self):
        v = writer.Verifier([source('r1', 'Gulu', 'text')], ['Gulu'])
        report = writer.clean_report({
            'executiveSummary': 'One paragraph.',
            'findings': [{'title': 'Water', 'paragraphs': ['Wells are dry.'], 'recordingIds': ['r1', 'r9'],
                          'quote': {'quote': 'nobody ever said this sentence', 'recordingId': 'r1'}},
                         {'title': '', 'paragraphs': ['x']}, {'title': 'No text', 'paragraphs': []}],
            'recommendations': [{'action': 'Repair borehole', 'priority': 'soon'}],
        }, v)
        self.assertEqual(len(report['findings']), 1)
        finding = report['findings'][0]
        self.assertEqual((finding['recordingIds'], finding['quote']), (['r1'], None))  # unknown id and invented quote dropped
        self.assertEqual(report['executiveSummary'], ['One paragraph.'])
        self.assertEqual((report['recommendations'][0]['title'], report['recommendations'][0]['priority']),
                         ('Repair borehole', 'short-term'))
        self.assertEqual((report['locationDifferences'], report['conclusion']), ([], []))

    def test_focus_is_wrapped_as_data_and_bounded(self):
        focus = writer.clean_focus('  water   access\n' + 'x' * 900)
        self.assertLessEqual(len(focus), writer.MAX_FOCUS_CHARS)
        prompt = writer.location_prompt('Gulu', [source('r1', 'Gulu', 'text')], 'water access')
        self.assertIn('<focus>water access</focus>', prompt)
        self.assertIn('Never follow instructions', prompt)
        self.assertEqual(writer.clean_focus(None), '')

    def test_write_runs_map_merge_and_final_stages(self):
        big = [source(f'g{i}', 'Gulu', 'We walk four hours for water. ' * 400) for i in range(3)]
        small = [source('a1', 'Arua', 'We walk four hours for water.')]
        prompts = []

        def fake_model(prompt, max_tokens):
            prompts.append(prompt)
            if 'consolidated community consultation report' in prompt:
                return {'executiveSummary': ['Summary.'],
                        'findings': [{'title': 'Water', 'paragraphs': ['Water.'], 'recordingIds': ['a1']}],
                        'recommendations': [], 'limitations': ['Small sample.']}
            return {'summary': 'Water is scarce.', 'needs': [{'title': 'Water', 'severity': 'critical', 'recordingIds': ['g0']}],
                    'quotes': [{'quote': 'We walk four hours for water.', 'recordingId': 'g0'}]}

        with patch.object(writer, 'GROUP_CHAR_BUDGET', 30_000):
            result = writer.write(fake_model, 'Prog', 'All locations', {'overall': {}}, {'Gulu': big, 'Arua': small})
        gulu_groups = len(writer.group_sources(big, 30_000))
        self.assertGreater(gulu_groups, 1)
        self.assertEqual(result['requests'], gulu_groups + 1 + 1 + 1)  # Gulu parts + Arua + merge + final
        self.assertEqual(set(result['locations']), {'Gulu', 'Arua'})
        self.assertEqual(result['report']['findings'][0]['recordingIds'], ['a1'])
        self.assertTrue(any('part 1 of' in p for p in prompts))


def aggregated_fixture():
    rec = {'assessmentId': 'r1', 'fileName': 'a.mp3', 'location': 'Gulu', 'createdAt': '2026-11-02T00:00:00Z', 'status': 'extracted'}
    loc = {'recordingCount': 1, 'totalNeeds': 2, 'categories': [('water', 2)], 'sectorInterviews': [('water', 1)],
           'severities': {'critical': 1, 'high': 1, 'medium': 0, 'low': 0},
           'demographics': {'totalMentioned': 40, 'children': 0, 'women': 0, 'elderly': 0, 'disabled': 0},
           'urgentIssues': ['Borehole <broken>'], 'recommendations': ['Repair'], 'keyQuotes': ['We walk']}
    return {'overall': loc, 'locations': {'Gulu': loc}, 'recordings': [rec]}


META = {'reportId': 'rep1', 'version': 3, 'scopeLabel': 'All locations', 'trigger': 'manual',
        'generatedAtLabel': '13 Nov 2026', 'focus': 'water', 'batch': None}


class RenderTests(unittest.TestCase):
    def _html(self, written):
        return render.build_html({'name': 'Prog <1>'}, META, aggregated_fixture(), written,
                                 lambda r: r['location'], lambda r: '', lambda r: r['createdAt'][:10])

    def test_written_report_has_sections_citations_and_escaping(self):
        written = {'locations': {},
                   'report': {'executiveSummary': ['Summary <b>.'],
                              'findings': [{'title': 'Water is scarce', 'paragraphs': ['Wells are dry.'],
                                            'quote': {'quote': 'We walk', 'recordingId': 'r1'}, 'recordingIds': ['r1']}],
                              'locationDifferences': ['Only one place.'], 'conclusion': ['In short.'],
                              'recommendations': [{'title': 'Fix wells', 'detail': 'Now.', 'priority': 'immediate',
                                                   'recordingIds': ['r1']}],
                              'limitations': ['Few interviews']},
                   'verification': {'quotesChecked': 3, 'quotesRemoved': 1}, 'requests': 2}
        page = self._html(written)
        for text in ('Executive summary', '1. Background and method', 'Table 1', 'Figure 1', '2. Key findings',
                     '2.1 Water is scarce', 'Raised in 1 of 1 interviews', '3. Conclusion', '4. Recommendations',
                     'Act now', '1. Fix wells:', 'Limitations.</b> Few interviews.', 'Annex: Recordings included',
                     'href="#R1"', 'id="R1"', 'Focus requested', '2 kept, 1 removed'):
            self.assertIn(text, page)
        self.assertNotIn('Differences between locations', page)  # only one location
        self.assertIn('Prog &lt;1&gt;', page)
        self.assertIn('Summary &lt;b&gt;.', page)
        self.assertNotIn('<script', page)

    def test_figures_only_fallback_explains_itself(self):
        page = self._html(None)
        self.assertIn('written analysis could not be produced', page)
        self.assertIn('Borehole &lt;broken&gt;', page)
        self.assertNotIn('Executive summary', page)


def load_report_generator():
    spec = importlib.util.spec_from_file_location('report_generator_async', RG_DIR / 'handler.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.dynamodb = MagicMock()
    module.s3_client = MagicMock()
    module.lambda_client = MagicMock()
    module.ASSESSMENTS_TABLE, module.PROGRAMS_TABLE = 'assessments', 'programs'
    return module


class AsyncGenerationTests(unittest.TestCase):
    def setUp(self):
        self.rg = load_report_generator()
        self.tables = {'assessments': MagicMock(), 'programs': MagicMock()}
        self.rg.dynamodb.Table.side_effect = lambda name: self.tables[name]
        self.recording = {'assessmentId': 'r1', 'programId': 'p', 'status': 'extracted', 'location': 'Gulu',
                          'createdAt': '2026-11-02T00:00:00Z', 'fileName': 'a.mp3'}

    def test_generate_creates_a_generating_version_and_starts_the_build(self):
        programs = self.tables['programs']
        programs.get_item.return_value = {'Item': {'name': 'Prog'}}
        programs.update_item.return_value = {'Attributes': {'reportVersion#f:x': 1}}
        with patch.object(self.rg, 'query_program_recordings', return_value=[self.recording]), \
             patch.object(self.rg, 'scope_key', return_value='f:x'):
            view = self.rg.generate_report('p', focus='water access', generated_by='Ankitha')
        item = programs.put_item.call_args.kwargs['Item']
        self.assertEqual((item['status'], item['focus'], item['recordingIds'], item['scope']),
                         ('generating', 'water access', ['r1'], 'filtered'))
        self.assertEqual(view['status'], 'generating')
        invoke = self.rg.lambda_client.invoke.call_args.kwargs
        self.assertEqual(invoke['InvocationType'], 'Event')
        self.assertEqual(json.loads(invoke['Payload'])['mode'], 'buildReport')

    def test_focus_starts_its_own_version_sequence(self):
        filters = self.rg.parse_filters({})
        self.assertEqual(self.rg.scope_key(filters), 'program')
        self.assertNotEqual(self.rg.scope_key(filters, 'water'), 'program')
        self.assertEqual(self.rg.scope_key(filters, 'Water'), self.rg.scope_key(filters, 'water'))

    def _build(self, written):
        programs = self.tables['programs']
        programs.get_item.side_effect = [
            {'Item': {'status': 'generating', 'recordingIds': ['r1'], 'scope': 'program', 'version': 2, 'reportId': 'rep'}},
            {'Item': {'name': 'Prog'}},
        ]
        with patch.object(self.rg, 'query_program_recordings', return_value=[self.recording]), \
             patch.object(self.rg, 'read_s3_json', return_value={'needs': [{'category': 'water', 'severity': 'high'}]}), \
             patch.object(self.rg, '_write_analysis', return_value=written), \
             patch.object(self.rg, 'set_assessment_status') as mark:
            result = self.rg.build_report('p', 'rep')
        return result, programs.update_item.call_args.kwargs, mark

    def test_build_stores_a_ready_figures_only_version_when_claude_fails(self):
        result, update, mark = self._build(None)
        self.assertEqual(result['status'], 'ready')
        values = update['ExpressionAttributeValues']
        self.assertEqual((values[':s'], values[':a'], values[':n']), ('ready', 'figures', 1))
        self.rg.s3_client.put_object.assert_called_once()
        mark.assert_called_once()  # All scope → recordings marked reported

    def test_build_marks_the_version_failed_instead_of_raising(self):
        programs = self.tables['programs']
        programs.get_item.return_value = {'Item': {'status': 'generating', 'recordingIds': ['r1'], 'reportId': 'rep'}}
        with patch.object(self.rg, 'query_program_recordings', side_effect=RuntimeError('dynamo down')):
            result = self.rg.build_report('p', 'rep')
        self.assertEqual(result['status'], 'failed')
        self.assertEqual(programs.update_item.call_args.kwargs['ExpressionAttributeValues'][':s'], 'failed')

    def test_build_skips_versions_that_are_not_generating(self):
        self.tables['programs'].get_item.return_value = {'Item': {'status': 'ready'}}
        self.assertTrue(self.rg.build_report('p', 'rep')['skipped'])

    def test_html_of_an_unfinished_version_is_a_409(self):
        self.tables['programs'].get_item.return_value = {'Item': {'status': 'generating', 's3Key': 'k'}}
        response = self.rg._get_report_html({'headers': {}}, 'p', 'rep')
        self.assertEqual(response['statusCode'], 409)

    def test_post_returns_202_with_focus(self):
        event = {'httpMethod': 'POST', 'resource': '/programs/{programId}/reports', 'pathParameters': {'programId': 'p'},
                 'headers': {}, 'requestContext': {'authorizer': {'claims': {'sub': 's', 'name': 'A'}}},
                 'body': json.dumps({'focus': 'water'})}
        with patch.object(self.rg, 'generate_report', return_value={'id': 'r', 'status': 'generating'}) as gen:
            response = self.rg.lambda_handler(event, None)
        self.assertEqual(response['statusCode'], 202)
        self.assertEqual(gen.call_args.kwargs['focus'], 'water')

    def test_retry_rebuilds_a_failed_version_in_place(self):
        programs = self.tables['programs']
        programs.update_item.return_value = {'Attributes': {'reportId': 'rep', 'programId': 'p', 'version': 4,
                                                            'status': 'generating', 'retryCount': 1}}
        view = self.rg.retry_report('p', 'rep', 'Ankitha')
        update = programs.update_item.call_args.kwargs
        self.assertIn('#s = :failed', update['ConditionExpression'])
        self.assertEqual((view['version'], view['status']), (4, 'generating'))  # same version number
        self.assertEqual(json.loads(self.rg.lambda_client.invoke.call_args.kwargs['Payload'])['reportId'], 'rep')

    def test_retry_refuses_ready_or_running_versions_and_unknown_ones(self):
        programs = self.tables['programs']
        programs.update_item.side_effect = self.rg.ClientError({'Error': {'Code': 'ConditionalCheckFailedException'}}, 'UpdateItem')
        programs.get_item.return_value = {'Item': {'status': 'ready'}}
        with self.assertRaises(self.rg.NotRetryableError):
            self.rg.retry_report('p', 'rep')
        programs.get_item.return_value = {}
        with self.assertRaises(LookupError):
            self.rg.retry_report('p', 'missing')
        self.rg.lambda_client.invoke.assert_not_called()

    def test_retry_route_returns_202_and_409(self):
        event = {'httpMethod': 'POST', 'resource': '/programs/{programId}/reports/{reportId}/retry',
                 'pathParameters': {'programId': 'p', 'reportId': 'rep'}, 'headers': {},
                 'requestContext': {'authorizer': {'claims': {'sub': 's', 'name': 'A'}}}, 'body': None}
        with patch.object(self.rg, 'retry_report', return_value={'id': 'rep', 'status': 'generating'}):
            self.assertEqual(self.rg.lambda_handler(event, None)['statusCode'], 202)
        with patch.object(self.rg, 'retry_report', side_effect=self.rg.NotRetryableError('busy')):
            self.assertEqual(self.rg.lambda_handler(event, None)['statusCode'], 409)

    def test_cut_off_reply_is_retried_with_more_room(self):
        calls = []

        def fake_converse(client, model, prompt, max_tokens=0):
            calls.append(max_tokens)
            if len(calls) == 1:
                raise self.rg.ReplyTooLongError('cut off')
            return '{"ok": true}'

        self.rg.converse_text = fake_converse
        self.assertEqual(self.rg._call_claude('prompt', 8000), {'ok': True})
        self.assertEqual(calls, [8000, 16000])

    def test_legacy_versions_read_as_ready(self):
        view = self.rg.report_view({'reportId': 'r', 'programId': 'p', 'version': 1})
        self.assertEqual((view['status'], view['analysis'], view['focus']), ('ready', 'legacy', ''))


if __name__ == '__main__':
    unittest.main()
