"""Long recordings: needs are extracted per segment and merged without loss; redaction tokens
land on the right words; future interview dates are refused."""

import importlib.util
import json
import re
import sys
import types
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'lambda' / '_common' / 'python'))
sys.modules.setdefault('boto3', MagicMock())
sys.modules.setdefault('botocore', types.ModuleType('botocore'))
sys.modules.setdefault('botocore.exceptions', types.SimpleNamespace(ClientError=Exception))
sys.modules.setdefault('botocore.config', types.SimpleNamespace(Config=MagicMock()))

import common  # noqa: E402


def load(name):
    spec = importlib.util.spec_from_file_location(f'{name.replace("-", "_")}_long', ROOT / 'lambda' / name / 'handler.py')
    module = importlib.util.module_from_spec(spec)
    with patch('boto3.client'), patch('boto3.resource'):
        spec.loader.exec_module(module)
    return module


def need(description, category='water', severity='medium', quote=''):
    return {'category': category, 'severity': severity, 'description': description, 'affectedPopulation': 'all', 'quote': quote}


class SplitTextTests(unittest.TestCase):
    def test_nothing_is_lost_or_repeated(self):
        for text in ('', 'short', 'spk_0: one two three.\nspk_1: four five? six!\n' * 300, 'x' * 5000, 'word ' * 2000):
            pieces = common.split_text(text, 700)
            self.assertEqual(''.join(pieces), text)
            self.assertTrue(all(len(p) <= 700 for p in pieces))

    def test_breaks_between_lines(self):
        pieces = common.split_text('spk_0: hello there friend\n' * 100, 500)
        self.assertTrue(all(p.endswith('\n') for p in pieces))


class ExtractorTests(unittest.TestCase):
    def setUp(self):
        self.ex = load('extractor')

    def run_extract(self, transcript, needs_for, groups=()):
        prompts = []

        def fake(client, model, prompt, max_tokens=0):
            prompts.append(prompt)
            if 'same underlying problem' in prompt:
                return {'groups': list(groups)}
            if 'one segment' in prompt:
                return {'needs': needs_for(prompt)}
            return {'summary': 'S', 'location': 'Uribia, Colombia', 'urgentIssues': ['u'], 'needs': ['must be ignored']}

        with patch.object(self.ex, 'converse_json', fake):
            return self.ex.extract(transcript), prompts

    def test_a_long_interview_gets_one_pass_per_segment(self):
        transcript = ''.join(f'spk_1: line {i} we have problem number {i} here.\n' for i in range(1000))  # ~46k chars, ~50 min
        data, prompts = self.run_extract(
            transcript, lambda p: [need(f'problem {re.search(r"segment .(\d+) of", p).group(1)}-{n}') for n in range(8)])
        segments = len(common.split_text(transcript, self.ex.SEGMENT_CHARS))
        self.assertGreaterEqual(segments, 6)
        self.assertEqual(len(data['needs']), segments * 8)  # grows with length instead of stopping at ~8
        self.assertEqual((data['summary'], data['location']), ('S', 'Uribia, Colombia'))
        sent = ''.join(re.search(r'<segment>\n(.*)\n</segment>', p, re.S).group(1) for p in sorted(
            (p for p in prompts if 'one segment' in p), key=lambda p: int(re.search(r'segment \((\d+)', p).group(1))))
        self.assertEqual(sent, transcript)  # every character is read

    def test_invented_quotes_are_blanked(self):
        data, _ = self.run_extract('spk_0: We have no water, at all!', lambda p: [
            need('a', quote='we have no water at all'), need('b', quote='there is never any water')])
        self.assertEqual([n['quote'] for n in data['needs']], ['we have no water at all', ''])

    def test_a_short_interview_has_no_merge_request(self):
        data, prompts = self.run_extract('spk_0: no water here', lambda p: [need('no water'), {'description': ''}, 'junk'])
        self.assertEqual([n['description'] for n in data['needs']], ['no water'])
        self.assertEqual(len(prompts), 2)

    def test_figures_in_the_notes_are_checked_against_the_transcript(self):
        def fake(client, model, prompt, max_tokens=0):
            if 'You are checking figures' in prompt:
                return {'corrections': [{'id': 1, 'said': 'Maybe 400 families', 'sentence': 'About 400 families need help.'}]}
            if 'one segment' in prompt:
                return {'needs': [need('About 400 displaced families need help.')]}
            return {'summary': 'About 400 displaced families need help.', 'urgentIssues': ['About 400 displaced families need help.', 5]}

        with patch.object(self.ex, 'converse_json', fake):
            data = self.ex.extract('spk_1: Maybe 400 families live here')
        self.assertEqual(data['summary'], 'About 400 families need help.')
        self.assertEqual(data['needs'][0]['description'], 'About 400 families need help.')
        self.assertEqual(data['urgentIssues'], ['About 400 families need help.', 5])

    def test_braces_in_the_interview_do_not_break_the_prompt(self):
        _, prompts = self.run_extract('spk_0: he said {rule} and {segment}', lambda p: [])
        self.assertTrue(any('he said {rule} and {segment}' in p for p in prompts))

    def test_merge_combines_a_group_and_keeps_the_worst_severity(self):
        needs = [need('no water'), need('clinic far', 'health'), need('no water for three days', severity='critical', quote='q')]
        merged = self.ex.merge_needs(needs, [{'entries': [1, 3], 'category': 'water', 'description': 'No water for three days.'}])
        self.assertEqual([m['description'] for m in merged], ['No water for three days.', 'clinic far'])
        self.assertEqual((merged[0]['severity'], merged[0]['quote'], merged[0]['affectedPopulation']), ('critical', 'q', 'all'))
        merged = self.ex.merge_needs(needs, [{'entries': [1, 3], 'category': 'nonsense'}])
        self.assertEqual((merged[0]['category'], merged[0]['description']), ('water', 'no water for three days'))

    def test_bad_groups_never_lose_a_need(self):
        needs = [need('a'), need('b', 'health'), need('c'), need('d')]
        for groups in (None, 'x', [[1, 2]], [{'entries': [1]}], [{'entries': [0, 9]}], [{'entries': ['1', 3]}],
                       [{'entries': [True, 3]}], [{'entries': None}], [{'entries': [1, 1]}]):
            self.assertEqual(len(self.ex.merge_needs(needs, groups)), 4, groups)
        overlapping = [{'entries': [1, 3]}, {'entries': [3, 4]}]  # 3 is already merged, so 4 stands alone
        self.assertEqual([n['description'] for n in self.ex.merge_needs(needs, overlapping)], ['a', 'b', 'd'])
        with patch.object(self.ex, 'converse_json', side_effect=RuntimeError('down')):
            self.assertEqual(self.ex.combine(needs), needs)

    def test_unknown_values_are_normalised(self):
        cleaned = self.ex.clean_need({'description': ' x ', 'category': 'Technology', 'severity': 'Severe'})
        self.assertEqual((cleaned['category'], cleaned['severity'], cleaned['description']), ('other', 'medium', 'x'))
        self.assertEqual(self.ex.clean_need({'description': 'x', 'category': 'Livelihoods'})['category'], 'livelihood')


class RedactorTests(unittest.TestCase):
    def setUp(self):
        self.rd = load('redactor')

    def redact(self, text, entities, comprehend=()):
        """Run the Claude + regex detectors (Comprehend spans given directly) and redact."""
        with patch.object(self.rd, 'converse_json', return_value=entities):
            claude, skipped, _ = self.rd._detect_claude_pii(text)
        spans = self.rd._snap_spans(text, claude + self.rd._detect_regex_pii(text) + list(comprehend))
        redacted, mappings = self.rd._redact_text(text, self.rd._merge_spans(spans + self.rd._repeat_names(text, spans)), 'id')
        return redacted, mappings, skipped

    def test_wrong_positions_from_claude_no_longer_eat_the_text(self):
        # The reported bug: the model's positions pointed at ordinary words
        text = 'spk_0: Hello, can I ask you a few questions about Sunrise Traders?\nspk_1: Yes.'
        redacted, _, skipped = self.redact(text, [{'line': 'L1', 'text': 'Sunrise Traders', 'type': 'business-name', 'start': 18, 'end': 45}])
        self.assertEqual(redacted, 'spk_0: Hello, can I ask you a few questions about [PII-BUSINESS_NAME-1]?\nspk_1: Yes.')
        self.assertEqual(skipped, 0)

    def test_removed_personal_details_expire_after_90_days(self):
        _, mappings, _ = self.redact('spk_0: I am Amina Yusuf.', [{'line': 'L1', 'text': 'Amina Yusuf', 'type': 'PERSON'}])
        days = (mappings[0]['expiresAt'] - __import__('time').time()) / 86400
        self.assertAlmostEqual(days, 90, delta=0.01)

    def test_whole_words_only(self):
        redacted, _, _ = self.redact('spk_0: Ann annoyed the planner Ann.', [{'line': 'L1', 'text': 'Ann', 'type': 'PERSON'}])
        self.assertEqual(redacted, 'spk_0: [PII-PERSON-1] annoyed the planner [PII-PERSON-2].')

    def test_wrong_line_id_is_recovered_for_names(self):
        text = 'spk_0: Good morning.\nspk_1: I am Amina Yusuf.\nspk_0: Thanks.\nspk_1: Ok.'
        for line in ('L1', 'L4', 'L99', None):
            self.assertIn('I am [PII-PERSON-1].', self.redact(text, [{'line': line, 'text': 'Amina  yusuf', 'type': 'PERSON'}])[0])

    def test_text_that_is_not_there_is_skipped_and_counted_not_guessed(self):
        text = 'spk_0: can I ask you a few questions'
        redacted, _, skipped = self.redact(text, [{'line': 'L1', 'text': 'Baraka Shop', 'type': 'ORG', 'start': 0, 'end': 20}])
        self.assertEqual((redacted, skipped), (text, 1))

    def test_wrong_line_id_falls_back_to_the_nearest_ordinary_phrase(self):
        text = ('spk_0: the wife of the chief came.\n' + 'spk_1: nothing here.\n' * 5
                + 'spk_1: later the wife of the chief spoke about water.\n')
        redacted, _, skipped = self.redact(text, [{'line': 'L5', 'text': 'wife of the chief', 'type': 'RELATIONSHIP'}])
        self.assertEqual(skipped, 0)
        self.assertIn('later the [PII-RELATIONSHIP-1] spoke', redacted)
        self.assertTrue(redacted.startswith('spk_0: the wife of the chief came.'))  # only the nearest one

    def test_whole_sentences_are_not_redacted(self):
        text = 'spk_0: so before we start I would like to ask you a few questions about your life here today.'
        redacted, _, skipped = self.redact(text, [{'line': 'L1', 'text': text[7:], 'type': 'OTHER'}])
        self.assertEqual((redacted, skipped), (text, 1))

    def test_other_detectors_are_snapped_to_words_and_off_speaker_labels(self):
        text = 'spk_0: Amina came.\nspk_1: yes'
        span = {'start': 3, 'end': 9, 'type': 'PERSON', 'confidence': 0.9, 'detectedBy': ['comprehend_pii']}  # 'spk_0: Am' cut badly
        self.assertEqual(self.redact(text, [], [span])[0], 'spk_0: [PII-PERSON-1] came.\nspk_1: yes')
        across = {**span, 'start': 13, 'end': len(text)}  # runs over the line break
        self.assertIn('\nspk_1: ', self.redact(text, [], [across])[0])

    def test_names_are_redacted_everywhere_but_common_words_are_not(self):
        text = 'spk_0: I am Amina.\nspk_1: Amina said hope is gone. Hope left.\nspk_0: We hope.'
        span = {'start': text.index('Amina'), 'end': text.index('Amina') + 5, 'type': 'PERSON', 'confidence': 0.95, 'detectedBy': ['x']}
        hope = {**span, 'start': text.index('Hope'), 'end': text.index('Hope') + 4}
        redacted, _, _ = self.redact(text, [], [span, hope])
        self.assertNotIn('Amina', redacted)
        self.assertIn('We hope.', redacted)

    def test_address_rule_ignores_ordinary_speech(self):
        for text in ('I have 3 children and there is no other way', 'we were 5 people living in that place',
                     '20 families walk down the long road'):
            self.assertEqual(self.rd._detect_regex_pii(text), [], text)
        self.assertEqual([s['type'] for s in self.rd._detect_regex_pii('I live at 742 Evergreen Terrace Road now')], ['ADDRESS'])

    def test_long_transcripts_are_checked_in_pieces_and_a_failed_piece_is_counted(self):
        text = ''.join(f'spk_1: this is line number {i} of the talk.\n' for i in range(1000))
        calls = []

        def fake(client, model, prompt, max_tokens):
            calls.append(prompt)
            if len(calls) == 1:
                raise common.ReplyTooLongError('cut off')
            return []

        with patch.object(self.rd, 'converse_json', fake):
            spans, _, failed = self.rd._detect_claude_pii(text)
        self.assertGreater(len(calls), 5)
        self.assertEqual(failed, 1)
        self.assertEqual(spans, [])

    def test_positions_are_right_in_later_pieces(self):
        text = 'spk_0: nothing to see in this line.\n' * 400 + 'spk_1: my name is Zeinab Omar.\n'

        def fake(client, model, prompt, max_tokens):
            match = re.search(r'(L\d+): spk_1: my name is Zeinab', prompt)
            return [{'line': match.group(1), 'text': 'Zeinab Omar', 'type': 'PERSON'}] if match else []

        with patch.object(self.rd, 'converse_json', fake):
            spans, _, _ = self.rd._detect_claude_pii(text)
        self.assertEqual([text[s['start']:s['end']] for s in spans], ['Zeinab Omar'])


class TranslatorTests(unittest.TestCase):
    def test_claude_translates_long_text_in_pieces(self):
        tr = load('translator')
        sizes = []

        def fake(client, model, prompt, max_tokens=0):
            sizes.append(len(prompt))
            return 'EN'

        with patch.object(tr, 'converse_text', fake):
            result = tr._translate_with_claude('spk_0: text text text\n' * 1500, 'Burmese')
        self.assertGreater(len(sizes), 4)
        self.assertLess(max(sizes), tr.CLAUDE_PIECE_CHARS + 500)
        self.assertEqual(set(result.split('\n')), {'EN'})


class InterviewDateTests(unittest.TestCase):
    def test_future_dates_are_refused(self):
        uv = load('upload-validator')
        today = datetime.now(timezone.utc).date()
        for ok in ('', today.isoformat(), '2025-01-31'):
            self.assertIsNone(uv._interview_date_problem(ok))
        self.assertIn('future', uv._interview_date_problem((today + timedelta(days=2)).isoformat()))
        self.assertIn('YYYY-MM-DD', uv._interview_date_problem('31/01/2026'))
        body = {'fileName': 'a.mp3', 'contentType': 'audio/mpeg', 'programName': 'P', 'metadata': {'date': '2999-01-01'}}
        self.assertIn('future', uv._validation_error(body))


class ParseReplyTests(unittest.TestCase):
    def test_json_with_prose_and_fences_around_it(self):
        for reply in ('[{"line": "L1"}]', '```json\n[{"line": "L1"}]\n```',
                      'Looking through carefully:\n- L3: "Niall" [PII-PERSON-1] is a name [1]\n\n```json\n[\n {"line": "L1"}\n]\n```',
                      'First [] then\n[{"line": "L1"}]\nThat is all.'):
            self.assertEqual(common.parse_model_json(reply), [{'line': 'L1'}], reply)
        self.assertEqual(common.parse_model_json('Here: {"a": [1, {"b": "}"}]} done'), {'a': [1, {'b': '}'}]})
        for bad in ('', 'no json here [1]', '[{"line": "L1"'):
            with self.assertRaises(ValueError):
                common.parse_model_json(bad)

    def test_retry_asks_for_json_only(self):
        prompts = []

        def fake(client, model, prompt, max_tokens=0):
            prompts.append(prompt)
            return '{"ok": 1}' if len(prompts) == 2 else 'sorry'

        with patch.object(common, 'converse_text', fake):
            self.assertEqual(common.converse_json(None, 'm', 'p'), {'ok': 1})
        self.assertIn('JSON only', prompts[1])


class UsageLogTests(unittest.TestCase):
    def test_token_use_is_logged(self):
        client = MagicMock()
        client.converse.return_value = {'output': {'message': {'content': [{'text': 'hi'}]}}, 'stopReason': 'end_turn',
                                        'usage': {'inputTokens': 11000, 'outputTokens': 900}}
        with self.assertLogs(level='INFO') as logs:
            common.converse_text(client, 'model', 'prompt')
        entry = json.loads(logs.records[0].getMessage())
        self.assertEqual((entry['inputTokens'], entry['outputTokens']), (11000, 900))


if __name__ == '__main__':
    unittest.main()
