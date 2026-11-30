"""The interview's location is found before place names are redacted."""

import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'lambda' / '_common' / 'python'))
sys.path.insert(0, str(ROOT / 'lambda' / 'redactor'))
sys.modules.setdefault('boto3', MagicMock())
sys.modules.setdefault('botocore', types.ModuleType('botocore'))
sys.modules.setdefault('botocore.exceptions', types.SimpleNamespace(ClientError=Exception))
sys.modules.setdefault('botocore.config', types.SimpleNamespace(Config=MagicMock()))

import location  # noqa: E402

TALK = 'spk_0: Y el comercio aquí en Maicao está abierto normal. spk_1: La ropa llega de Riohacha.'


def reply(**changes):
    return {'nameInTranscript': 'Maicao', 'quote': 'el comercio aquí en Maicao está abierto normal', 'town': 'Maicao', 'region': 'La Guajira',
            'country': 'Colombia', 'confidence': 'high', **changes}


class ChooseTests(unittest.TestCase):
    def test_proven_location(self):
        self.assertEqual(location.choose(reply(), TALK), 'Maicao, La Guajira, Colombia')
        self.assertEqual(location.choose(reply(confidence='medium', region=''), TALK), 'Maicao, Colombia')
        self.assertEqual(location.choose(reply(town='Kassala', region='Kassala', country='Sudan'), TALK), 'Kassala, Sudan')

    def test_other_scripts(self):
        talk = 'spk_0: الطريق من الدامر كان زحمة الحمد لله'
        r = reply(nameInTranscript='الدامر', quote='الطريق من الدامر كان زحمة', town='Ed Damer', region='River Nile', country='Sudan')
        self.assertEqual(location.choose(r, talk), 'Ed Damer, River Nile, Sudan')

    def test_unproven_locations_are_dropped(self):
        for bad in (reply(confidence='low'), reply(confidence=None), reply(quote='aquí en Maicao vivimos todos'), reply(quote=''),
                    reply(nameInTranscript=''), reply(nameInTranscript='Uribia'), reply(quote='La ropa llega de Riohacha'),
                    reply(town='', region='', country=''), reply(confidence='medium', country=''), reply(quote=None), {}, None, [], 'x'):
            self.assertEqual(location.choose(bad, TALK), '', bad)

    def test_descriptions_and_guesses_are_removed(self):
        r = reply(town='Maicao (market stall)', region='possibly La Guajira', country=['x'])
        self.assertEqual(location.choose(r, TALK), 'Maicao, La Guajira')
        self.assertLessEqual(len(location.choose(reply(town='M' * 500), TALK)), 80)


class DetectTests(unittest.TestCase):
    def detect(self, *replies):
        prompts = []

        def fake(client, model, prompt, max_tokens):
            prompts.append(prompt)
            answer = replies[len(prompts) - 1]
            if isinstance(answer, Exception):
                raise answer
            return answer
        with patch.object(location, 'converse_json', fake):
            return location.detect(None, 'm', TALK), prompts

    def test_bad_proof_is_asked_for_once_more(self):
        found, prompts = self.detect(reply(quote='la ropa de Maicao'), reply())
        self.assertEqual((found, len(prompts)), ('Maicao, La Guajira, Colombia', 2))
        self.assertEqual(len(self.detect(reply(confidence='low'))[1]), 1)

    def test_failure_never_stops_redaction_and_nothing_unredacted_is_logged(self):
        logged = []
        with patch.object(location, 'log_warning', lambda *a, **k: logged.append(str((a, k)))), \
             patch.object(location, 'log_info', lambda *a, **k: logged.append(str((a, k)))):
            self.assertEqual(self.detect(RuntimeError('Maicao down'))[0], '')
            self.assertTrue(self.detect(reply(reasoning='Maicao is here'))[0])
        self.assertEqual(len(logged), 2)
        self.assertNotIn('Maicao', ' '.join(logged))


class HandlerTests(unittest.TestCase):
    def load(self, name):
        spec = importlib.util.spec_from_file_location(f'{name}_location', ROOT / 'lambda' / name / 'handler.py')
        module = importlib.util.module_from_spec(spec)
        with patch('boto3.client'), patch('boto3.resource'):
            spec.loader.exec_module(module)
        module.ASSESSMENTS_TABLE, module.TOKEN_MAP_TABLE = 'a', ''
        return module

    def run_redactor(self, found, original='original'):
        rd = self.load('redactor')

        def read(client, bucket, key):
            if key.endswith('processed-transcript.txt') and isinstance(original, Exception):
                raise original
            return original if key.endswith('processed-transcript.txt') else 'spk_0: We are in Maicao.'
        written = {}
        with patch.object(rd, 'read_s3_text', read), patch.object(rd, 'write_s3_text', lambda c, b, k, t: written.update({k: t})), \
             patch.object(rd, '_detect_claude_pii', return_value=([], 0, 0)), patch.object(rd, '_detect_comprehend_pii', return_value=[]), \
             patch.object(rd, '_detect_comprehend_entities', return_value=[{'start': 17, 'end': 23, 'type': 'LOCATION', 'text': 'Maicao',
                                                                          'confidence': 0.9, 'detectedBy': ['comprehend_entities']}]), \
             patch.object(rd.location, 'detect', return_value=found) as detect, patch.object(rd, 'set_assessment_status') as status:
            result = rd.lambda_handler({'assessmentId': 'id', 'translatedS3Key': 'work/id/translated.txt'}, None)
        return result, status.call_args.kwargs, detect.call_args.args[2], written

    def test_location_is_kept_and_the_transcript_stays_redacted(self):
        result, saved, read_text, written = self.run_redactor('Maicao, Colombia')
        self.assertEqual((result['location'], saved['extractedLocation'], read_text), ('Maicao, Colombia', 'Maicao, Colombia', 'original'))
        self.assertTrue(all('Maicao' not in text for text in written.values()))

    def test_without_a_location_or_original_transcript(self):
        result, saved, read_text, _ = self.run_redactor('', RuntimeError('missing'))
        self.assertEqual((result['location'], read_text), ('', 'spk_0: We are in Maicao.'))
        self.assertNotIn('extractedLocation', saved)

    def test_extractor_uses_the_redactors_location_and_never_erases_it(self):
        ex = self.load('extractor')
        for event, from_text, expected in (({'location': 'Maicao, Colombia'}, '', 'Maicao, Colombia'), ({}, 'Uribia, Colombia', 'Uribia, Colombia'),
                                           ({'location': 'Maicao'}, 'Uribia', 'Maicao'), ({}, '', None)):
            with patch.object(ex, 'read_s3_text', return_value='t'), patch.object(ex, 'write_s3_json'), \
                 patch.object(ex, 'extract', return_value={'needs': [], 'location': from_text}), patch.object(ex, 'set_assessment_status') as status:
                ex.lambda_handler({'assessmentId': 'id', 'redactedS3Key': 'k', **event}, None)
            self.assertEqual(status.call_args.kwargs.get('extractedLocation'), expected, event)


    def test_extractor_keeps_its_notes_in_clean_so_they_outlive_work(self):
        ex = self.load('extractor')
        with patch.object(ex, 'read_s3_text', return_value='t'), patch.object(ex, 'write_s3_json') as write,              patch.object(ex, 'extract', return_value={'needs': [], 'location': ''}), patch.object(ex, 'set_assessment_status'):
            result = ex.lambda_handler({'assessmentId': 'id', 'redactedS3Key': 'k'}, None)
        self.assertEqual(write.call_args.args[2], 'clean/id/extracted.json')
        self.assertEqual(result['extractedS3Key'], 'clean/id/extracted.json')


if __name__ == '__main__':
    unittest.main()
