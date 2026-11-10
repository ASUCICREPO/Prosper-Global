"""Evaluator Lambda — WER / PII-recall test harness (placeholder).

TODO:
- Word Error Rate (WER) against ground-truth transcripts
- PII recall against known PII items
- Per-language accuracy breakdown, stored in S3/DynamoDB
"""

from common import log_info


def lambda_handler(event, context):
    """Return empty metrics until the evaluation harness is implemented."""
    log_info('Evaluator invoked', event_keys=list(event.keys()))
    return {
        'message': 'Evaluator not yet implemented',
        'metrics': {'wer': None, 'piiRecall': None},
    }
