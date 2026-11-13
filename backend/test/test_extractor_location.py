"""Location names from the extractor stay short: place names only, no descriptions or guesses."""

import os
import sys
import unittest
from unittest import mock

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, '..', 'lambda', '_common', 'python'))
sys.path.insert(0, os.path.join(HERE, '..', 'lambda', 'extractor'))

with mock.patch('boto3.client'), mock.patch('boto3.resource'):
    import handler as extractor  # noqa: E402


class CleanLocationTests(unittest.TestCase):
    def check(self, raw, expected):
        self.assertEqual(extractor.clean_location(raw), expected)

    def test_drops_parenthetical_descriptions(self):
        self.check('Displaced persons settlement (host community location undisclosed), Sudan',
                   'Displaced persons settlement, Sudan')
        self.check('La Guajira region, Colombia (specific community near Uribia, along a road corridor)',
                   'La Guajira region, Colombia')

    def test_drops_vague_parts_and_hedges(self):
        self.check('Unspecified settlement with a club and old school hosting displaced families, likely in Sudan', 'Sudan')
        self.check('Possibly Kassala, Sudan', 'Kassala, Sudan')

    def test_keeps_good_names(self):
        self.check('Near Uribia, La Guajira, Colombia', 'Near Uribia, La Guajira, Colombia')

    def test_empty_and_non_text(self):
        self.check('', '')
        self.check(None, '')
        self.check('Unknown', '')
        self.check('(undisclosed)', '')


if __name__ == '__main__':
    unittest.main()
