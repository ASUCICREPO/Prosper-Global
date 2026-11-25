"""Figures in AI-written text are compared with what was said (figures.py)."""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'lambda' / '_common' / 'python'))
sys.path.insert(0, str(ROOT / 'lambda' / 'report-generator'))

import figures  # noqa: E402
import render  # noqa: E402
import writer  # noqa: E402

TALK = ('spk_1: Maybe 400 families with people living with their parents. spk_0: How many are displaced? spk_1: 6 of 10.\n'
        'spk_2: There is no ambulance, and there is no hospital for 50-60 thousand. [PII-AGE-25] pregnant. Bread is 150. I sold goats for 80.')
WRONG = 'A community of 400 displaced families, estimated at 50,000 to 60,000 people, has no hospital.'
RIGHT = 'A community of about 400 families has no hospital.'


def model(*corrections, prompts=None):
    def call(prompt, max_tokens):
        if prompts is not None:
            prompts.append(prompt)
        return {'corrections': list(corrections)}
    return call


def fix(sentence, said='Maybe 400 families with people', number=1):
    return {'id': number, 'said': said, 'sentence': sentence}


class FigureReadingTests(unittest.TestCase):
    def test_digits_words_ranges_and_scales(self):
        for text, expected in (('50-60 thousand', {50_000, 60_000}), ('50,000 to 60,000 people', {50_000, 60_000}),
                               ('three in ten', {3, 10}), ('two hundred', {200}), ('sixty-five needs', {65}), ('2.5 hours', {2.5}),
                               ('200.000 pesos', {200_000}), ('10-15%', {10, 15}), ('one person', set()), ('[PII-AGE-25] old', set()),
                               ('R1 and v2', set()), ('someone often', set())):
            self.assertEqual(figures.values(text), expected, text)


class CheckTests(unittest.TestCase):
    def run_check(self, texts, *corrections, stats=None, prompts=None):
        return figures.check(model(*corrections, prompts=prompts), texts, [TALK], stats)

    def test_the_passages_around_the_figures_are_sent_and_the_sentence_is_corrected(self):
        prompts = []
        (text,), result = self.run_check([f'Intro here. {WRONG} End here.'], fix(RIGHT), prompts=prompts)
        self.assertEqual(text, f'Intro here. {RIGHT} End here.')
        self.assertEqual((result['checked'], result['corrected'], result['failed'], result['unmatched']), (1, 1, 0, []))
        for said in ('Maybe 400 families', 'no hospital for 50-60 thousand'):
            self.assertIn(said, prompts[0])

    def test_corrections_need_proof_and_bring_in_no_new_figures(self):
        for bad in (fix(RIGHT, said='there are 400 families in total'),                  # not what was said
                    fix(RIGHT, said=''), fix(RIGHT, said='living with their parents'),    # no figure in the proof
                    fix(RIGHT.replace('400', '2,000')), fix('No hospital.'), fix('x ' * 400),
                    fix(RIGHT, number=9), {'id': True}, {'id': None}, 'junk', fix('')):
            (text,), result = self.run_check([WRONG], bad)
            self.assertEqual((text, result['corrected']), (WRONG, 0), bad)

    def test_a_share_may_be_spelled_out(self):
        old = 'Among families, 6 are displaced in this community.'
        new = 'Among families, 6 out of 10 are displaced in this community.'
        self.assertEqual(self.run_check([old], fix(new, said='6 of 10'))[0], [new])

    def test_invented_figures_are_listed_but_shortened_prices_and_statistics_are_not(self):
        texts = ['A pregnant woman aged 25 has no care.', 'Goats sell for 80,000.', 'Raised in 5 of 8 interviews.', 'One of 400 left.']
        result = self.run_check(texts, stats={'a': 5, 'b': 8})[1]
        self.assertEqual(result['unmatched'], ['A pregnant woman aged 25 has no care.'])

    def test_a_failed_check_keeps_the_text(self):
        def broken(prompt, max_tokens):
            raise RuntimeError('down')
        for call in (broken, lambda p, m: {}, lambda p, m: ['x']):
            texts, result = figures.check(call, [WRONG], [TALK])
            self.assertEqual((texts, result['failed']), ([WRONG], 1))

    def test_no_figures_means_no_request(self):
        prompts = []
        self.run_check(['Water is scarce.', ''], prompts=prompts)
        self.assertEqual(prompts, [])

    def test_many_sentences_are_checked_in_batches(self):
        prompts = []
        self.run_check([f'There are {n} wells here.' for n in range(2, 47)], prompts=prompts)
        self.assertEqual(len(prompts), 3)


class ReportTests(unittest.TestCase):
    def test_every_part_of_the_report_is_checked(self):
        source = writer.interview_source('R1', 'Gulu', '2026-11-01', {}, TALK)
        seen = []
        report = {'executiveSummary': [WRONG], 'findings': [{'title': 'Over 400 homes', 'paragraphs': ['Title 401.'], 'recordingIds': []}],
                  'locationDifferences': ['Diff 402.'], 'conclusion': ['End 403.'], 'limitations': ['Lim 404.'],
                  'otherUrgentNeeds': ['Other 405.'], 'recommendations': [{'title': 'Do 406', 'detail': 'Why 407.'}]}

        def call(prompt, max_tokens):
            seen.append(prompt)
            return {'corrections': [fix(RIGHT)]}

        result = writer.check_figures(call, report, [source], {})
        self.assertEqual(report['executiveSummary'], [RIGHT])
        for n in range(401, 408):
            self.assertIn(str(n), seen[0])
        self.assertEqual(len(result['unmatched']), 7)

    def test_unfound_figures_are_listed_at_the_end(self):
        self.assertIn('Figures to check before sharing', render._figures_to_check({'figures': {'unmatched': ['Aged <25>.']}}))
        self.assertIn('Aged &lt;25&gt;.', render._figures_to_check({'figures': {'unmatched': ['Aged <25>.']}}))
        for written in (None, {}, {'figures': {'unmatched': []}}):
            self.assertEqual(render._figures_to_check(written), '')


if __name__ == '__main__':
    unittest.main()
