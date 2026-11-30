"""Unreliable transcripts never reach the notes: Transcribe → Whisper → stop with a reason."""

import importlib.util
import io
import json
import sys
import time
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
for folder in ('_common/python', 'transcribe-handler'):
    sys.path.insert(0, str(ROOT / 'lambda' / folder))
sys.modules.setdefault('boto3', MagicMock())
sys.modules.setdefault('botocore', types.ModuleType('botocore'))
sys.modules.setdefault('botocore.config', types.SimpleNamespace(Config=MagicMock()))


class _ClientError(Exception):
    def __init__(self, response, operation=''):
        super().__init__(operation)
        self.response = response


sys.modules.setdefault('botocore.exceptions', types.SimpleNamespace(ClientError=_ClientError))

import quality  # noqa: E402
import whisper  # noqa: E402

ClientError = _ClientError
whisper.ClientError = _ClientError  # other test modules stub botocore differently


def load(name):
    spec = importlib.util.spec_from_file_location(f'{name}_quality', ROOT / 'lambda' / name / 'handler.py')
    module = importlib.util.module_from_spec(spec)
    with patch('boto3.client'), patch('boto3.resource'):
        spec.loader.exec_module(module)
    return module


def aws(confidence=0.9, words=50, code='fr-FR', languages=None):
    items = [{'type': 'pronunciation', 'start_time': str(i), 'end_time': str(i + 1),
              'alternatives': [{'content': f'w{i}', 'confidence': str(confidence)}]} for i in range(words)]
    return {'results': {'transcripts': [{'transcript': 'w ' * words}], 'items': items, 'language_code': code,
                        'language_identification': [{'code': c, 'score': str(s)} for c, s in (languages or [(code, 0.99)])]}}


def segment(text='one two three four five six', logprob=-0.2, speaker='SPEAKER_00', **more):
    return {'start': 0, 'end': 4, 'text': text, 'avg_logprob': logprob, 'speaker': speaker, **more}


class TranscribeQualityTests(unittest.TestCase):
    def test_measured_recordings(self):
        for confidence, code, languages in ((0.81, 'ar-AE', [('ar-AE', 0.517), ('ar-SA', 0.482)]), (0.82, 'sw-KE', [('sw-KE', 0.999)]),
                                            (0.93, 'fr-FR', [('fr-FR', 0.997)])):
            self.assertEqual(quality.transcribe_quality(aws(confidence, code=code, languages=languages))[1], '')
        for confidence, code, languages in ((0.30, 'ml-IN', [('ml-IN', 0.42), ('si-LK', 0.19)]), (0.22, 'ta-IN', [('ta-IN', 0.34)])):
            self.assertIn('could not be recognized', quality.transcribe_quality(aws(confidence, code=code, languages=languages))[1])

    def test_unsure_language_counts_only_when_detected(self):
        data = aws(0.8, code='ml-IN', languages=[('ml-IN', 0.42)])
        self.assertIn('language could not be identified', quality.transcribe_quality(data)[1])
        self.assertEqual(quality.transcribe_quality(data, detected=False)[1], '')

    def test_silence_and_missing_scores(self):
        self.assertIn('almost no speech', quality.transcribe_quality(aws(words=3))[1])
        self.assertIn('no speech', quality.transcribe_quality({'results': {'transcripts': [{'transcript': ' '}], 'items': []}})[1])
        self.assertEqual(quality.transcribe_quality({'results': {'transcripts': [{'transcript': 'bonjour'}]}}), (None, ''))
        broken = {'results': {'transcripts': [{'transcript': 'x'}], 'items': [{'type': 'pronunciation'}, {'type': 'pronunciation', 'alternatives': []}]}}
        self.assertEqual(quality.transcribe_quality(broken), (None, ''))


class WhisperQualityTests(unittest.TestCase):
    def test_measured_recordings(self):
        self.assertEqual(quality.whisper_quality({'segments': [segment(logprob=-0.15)]})[1], '')
        for logprob in (-1.58, -1.98):
            self.assertIn('could not be recognized', quality.whisper_quality({'segments': [segment(logprob=logprob)]})[1])

    def test_mixed_scripts_mean_noise(self):
        noise = 'மாங்கநிஞ்ஜ்லுபி லாயம் அக்ரி માંગણીં જોબી ચોનુંમનોં ശേ നീ ത one two'
        self.assertIn('writing systems', quality.whisper_quality({'segments': [segment(noise)]})[1])
        arabic = 'هنا في كسلا المدينة والسوق UNICEF cash transfer'
        self.assertEqual(quality.whisper_quality({'segments': [segment(arabic)]})[1], '')

    def test_looping_text_is_refused_even_with_a_good_score(self):
        loop = ' '.join(['ස්තිය'] * 30) + ' කරන්න බිතු සිටින්න'
        reply = {'segments': [segment(loop, logprob=-0.27), segment('මෙන්නින් කරන්න බිතු', logprob=-0.3)]}
        self.assertIn('repeats', quality.whisper_quality(reply)[1])
        normal = ('Assalamualaikum waze na vijana. Mimi naitua Hassan Galgalo kutoka Prosper Global na huyu ni muenzangu Kevin '
                  'ataandika maelezo. Tunataka kuzungumza kuhusu soko la mifugo, beya chakula, pesa na simu.')
        self.assertEqual(quality.whisper_quality({'segments': [segment(normal), segment('Tunakubali. Tunakubali. Dio. Sawa.')]})[1], '')
        self.assertLess(quality._repetition(normal), quality.MAX_REPETITION)

    def test_word_scores_and_empty(self):
        words = [{'word': 'a', 'score': 0.2}] * 10
        self.assertIn('could not be recognized', quality.whisper_quality({'segments': [segment(logprob=None, words=words)]})[1])
        for reply in ({}, {'segments': []}, {'segments': [None, segment('hi')]}):
            self.assertIn('almost no speech', quality.whisper_quality(reply)[1])


class WhisperClientTests(unittest.TestCase):
    def test_request_body(self):
        body, content_type = whisper.build_request(b'AUDIO', 'raw/id/Entrevista ñ.MP3', 'sw')
        boundary = content_type.split('boundary=')[1].encode()
        self.assertTrue(body.startswith(b'--' + boundary) and body.endswith(b'--' + boundary + b'--\r\n'))
        for text in (b'verbose_json', b'name="language"\r\n\r\nsw', b'filename="audio.mp3"', b'\r\n\r\nAUDIO\r\n'):
            self.assertIn(text, body)
        self.assertNotIn(b'name="language"', whisper.build_request(b'A', 'x.wav')[0])
        self.assertIn(b'filename="audio.mp3"', whisper.build_request(b'A', 'x.m"p\r\n3')[0])

    def test_transcript_uses_the_pipelines_speaker_labels(self):
        def at(start, end, text):
            return {'start': start, 'end': end, 'text': text}
        reply = {'language': 'sw', 'segments': [at(0, 4, 'Habari'), at(4, 8, ' za leo'), at(8, 14, 'Nzuri'), at(14, 15, ''), None, at(90, 95, 'Sawa')]}
        turns = whisper.speaker_turns({'results': {'speaker_labels': {'segments': [
            {'start_time': '0', 'end_time': '8.5', 'speaker_label': 'spk_3'}, {'start_time': '8.5', 'end_time': '15', 'speaker_label': 'spk_1'},
            {'start_time': 'x'}, {}]}}})
        self.assertEqual(whisper.transcript(reply, turns), 'spk_0: Habari za leo\nspk_1: Nzuri Sawa')
        self.assertEqual(whisper.transcript(reply), 'spk_0: Habari za leo Nzuri Sawa')
        for nothing in (None, {}, {'results': {}}, {'results': {'speaker_labels': None}}):
            self.assertEqual(whisper.speaker_turns(nothing), [])
        self.assertEqual((whisper.language_of(reply), whisper.language_of({'language': 'ku'}), whisper.language_of({})), ('sw-KE', 'ku', ''))

    def test_not_deployed_or_broken_is_unavailable_not_an_error(self):
        s3, sm = MagicMock(), MagicMock()
        with patch.object(whisper, 'ENDPOINT', ''):
            self.assertIsNone(whisper.submit(s3, sm, 'b', 'id', 'raw/id/a.mp3'))
        with patch.object(whisper, 'ENDPOINT', 'e'):
            s3.get_object.return_value = {'Body': io.BytesIO(b'x'), 'ContentLength': 1}
            sm.invoke_endpoint_async.side_effect = ClientError({'Error': {'Code': 'ValidationError'}})
            self.assertIsNone(whisper.submit(s3, sm, 'b', 'id', 'raw/id/a.mp3'))
            s3.get_object.return_value = {'ContentLength': whisper.MAX_AUDIO_BYTES + 1}
            self.assertIsNone(whisper.submit(s3, sm, 'b', 'id', 'raw/id/a.mp3'))

    def test_result_states(self):
        def s3_with(**objects):
            def get(Bucket, Key):
                if Key in objects:
                    return {'Body': io.BytesIO(objects[Key].encode())}
                raise ClientError({'Error': {'Code': 'NoSuchKey'}})
            return MagicMock(get_object=get)
        self.assertEqual(whisper.result(s3_with(), 'b', 'out', 'bad'), (None, ''))
        self.assertEqual(whisper.result(s3_with(out='{"language":"sw"}'), 'b', 'out', 'bad'), ({'language': 'sw'}, ''))
        self.assertIn('unreadable', whisper.result(s3_with(out='<html>'), 'b', 'out', 'bad')[1])
        self.assertIn('could not process', whisper.result(s3_with(bad='oops'), 'b', 'out', 'bad')[1])


class HandlerTests(unittest.TestCase):
    def setUp(self):
        self.h = load('transcribe-handler')
        self.table = self.h.dynamodb.Table.return_value
        self.table.get_item.return_value = {'Item': {'s3Key': 'raw/id/a.mp3', 'language': ''}}
        self.written = {}
        for target in (patch.object(self.h, 'write_s3_text', lambda c, b, k, t: self.written.update({k: t})),
                       patch.object(self.h, 'set_assessment_status')):
            mock = target.start()
            self.addCleanup(target.stop)
        self.status = mock

    def poll(self, data=None, status='COMPLETED', event=None, **job):
        self.h.transcribe_client.get_transcription_job.return_value = {
            'TranscriptionJob': {'TranscriptionJobStatus': status, 'LanguageCode': 'fr-FR', **job}}
        self.h.s3_client.get_object.return_value = {'Body': io.BytesIO(json.dumps(data or {}).encode())}
        return self.h.lambda_handler(event or {'assessmentId': 'id', 'transcriptionJobName': 'j'}, None)

    def test_good_transcript_is_stored_with_its_confidence(self):
        result = self.poll(aws(0.9))
        self.assertEqual((result['status'], result['language']), ('transcribed', 'fr-FR'))
        self.assertEqual(self.status.call_args.kwargs, {'transcriptionEngine': 'transcribe', 'detectedLanguage': 'fr-FR', 'transcriptionConfidence': 90})

    def test_unreliable_or_failed_goes_to_whisper(self):
        for kwargs in ({'data': aws(0.25)}, {'status': 'FAILED', 'FailureReason': 'bad audio.'}):
            with patch.object(self.h.whisper, 'submit', return_value={'output': 'o', 'failure': 'f'}):
                result = self.poll(**kwargs)
            self.assertEqual((result['status'], result['whisper']['output']), ('transcribing', 'o'))
            self.assertTrue(result['transcribeProblem'])
            self.assertEqual(self.written, {})

    def test_whisper_is_not_used_when_it_is_not_needed(self):
        with patch.object(self.h.whisper, 'submit') as submit:
            for confidence in (0.5, 0.6, 0.9):
                self.assertEqual(self.poll(aws(confidence))['status'], 'transcribed')
            for words in (0, 3):
                with self.assertRaises(self.h.UnreliableTranscriptError):
                    self.poll(aws(words=words))
        submit.assert_not_called()

    def test_without_whisper_the_recording_stops_with_a_reason(self):
        with patch.object(self.h.whisper, 'submit', return_value=None), self.assertRaises(self.h.UnreliableTranscriptError):
            self.poll(aws(0.25))
        reason = self.table.update_item.call_args.kwargs['ExpressionAttributeValues'][':r']
        self.assertIn('25% confidence', reason)
        self.assertIn('not used in reports', reason)
        self.assertEqual(self.written, {})

    def whisper_event(self, started=None):
        return {'assessmentId': 'id', 'transcriptionJobName': '', 'status': 'transcribing', 'transcribeProblem': 'problem one',
                'whisper': {'output': 'o', 'failure': 'f', 'startedAt': started or int(time.time())}}

    def test_whisper_result_is_used_waited_for_or_refused(self):
        good = {'language': 'sw', 'segments': [segment(words=[{'score': 0.8}])]}
        with patch.object(self.h.whisper, 'result', return_value=(good, '')):
            self.assertEqual(self.poll(event=self.whisper_event())['language'], 'sw-KE')
        self.assertEqual(self.status.call_args.kwargs['transcriptionEngine'], 'whisper')
        self.assertIn('spk_0: one two', list(self.written.values())[0])

        with patch.object(self.h.whisper, 'result', return_value=(None, '')):
            event = self.whisper_event()
            self.assertEqual(self.poll(event=event), event)  # keep waiting
            with self.assertRaisesRegex(self.h.UnreliableTranscriptError, 'in time'):
                self.poll(event=self.whisper_event(started=1))
        for outcome in (({'language': 'ta', 'segments': [segment(logprob=-1.9)]}, ''), (None, 'Whisper could not process the audio'),
                        ({'segments': [segment()]}, '')):
            with patch.object(self.h.whisper, 'result', return_value=outcome), self.assertRaisesRegex(
                    self.h.UnreliableTranscriptError, 'problem one; second engine'):
                self.poll(event=self.whisper_event())

    def test_file_refused_by_transcribe_goes_straight_to_whisper(self):
        with patch.object(self.h.whisper, 'submit', return_value={'output': 'o', 'failure': 'f'}):
            result = self.poll(event={'assessmentId': 'id', 'transcriptionJobName': '', 'transcribeProblem': 'refused'})
        self.assertIn('whisper', result)
        self.h.transcribe_client.get_transcription_job.assert_not_called()


class StarterTests(unittest.TestCase):
    def start(self, language, error=None):
        s = load('transcribe-starter')
        s.BUCKET_NAME, s.ClientError = 'b', _ClientError
        s.dynamodb.Table.return_value.get_item.return_value = {'Item': {'s3Key': 'raw/id/a.mp3', 'language': language}}
        if error:
            s.transcribe_client.start_transcription_job.side_effect = s.ClientError({'Error': {'Code': error}}, 'x')
        with patch.object(s, 'set_assessment_status'):
            return s, s.lambda_handler({'assessmentId': 'id'}, None)

    def test_burmese_is_sent_to_transcribe(self):
        s, _ = self.start('my-MM')
        self.assertEqual(s.transcribe_client.start_transcription_job.call_args.kwargs['LanguageCode'], 'my-MM')

    def test_refused_file_is_handed_on_but_other_errors_are_retried(self):
        self.assertTrue(self.start('', 'BadRequestException')[1]['transcribeProblem'])
        with self.assertRaises(Exception):
            self.start('', 'LimitExceededException')


class OtherFallbackTests(unittest.TestCase):
    def test_claude_translates_when_aws_translate_fails(self):
        tr = load('translator')
        for aws_result, expected in ((RuntimeError('down'), 'from claude'), (None, 'from aws')):
            with patch.object(tr, 'read_s3_text', return_value='hola'), patch.object(tr, 'set_assessment_status'), \
                 patch.object(tr, 'write_s3_text') as write, \
                 patch.object(tr, '_translate_with_aws', side_effect=aws_result, return_value='from aws'), \
                 patch.object(tr, '_translate_with_claude', return_value='from claude') as claude:
                tr.lambda_handler({'assessmentId': 'id', 'transcriptS3Key': 'k', 'language': 'es-US'}, None)
            self.assertEqual(write.call_args.args[3], expected)
            if aws_result:
                self.assertEqual(claude.call_args.args[1], 'Spanish')

    def test_failed_comprehend_is_recorded_and_redaction_continues(self):
        sys.path.insert(0, str(ROOT / 'lambda' / 'redactor'))
        rd = load('redactor')
        rd.comprehend_client.detect_pii_entities.side_effect = RuntimeError('down')
        rd.comprehend_client.detect_entities.return_value = {'Entities': []}
        with patch.object(rd, 'read_s3_text', return_value='spk_0: We have no water.'), patch.object(rd, 'write_s3_text') as write, \
             patch.object(rd, '_detect_claude_pii', return_value=([], 0, 0)), patch.object(rd.location, 'detect', return_value=''):
            result = rd.lambda_handler({'assessmentId': 'id', 'translatedS3Key': 'k'}, None)
        self.assertEqual(result['redactionChecksFailed'], ['comprehendPii'])
        self.assertFalse(any('review-flagged/' in str(c) for c in write.call_args_list))
        self.assertTrue(any('clean/id/redacted.txt' in str(c) for c in write.call_args_list))


if __name__ == '__main__':
    unittest.main()
