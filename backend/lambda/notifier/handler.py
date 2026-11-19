"""Notifier Lambda — final pipeline step (email notification placeholder).

TODO: send an SES summary email to configured recipients once SES_FROM_EMAIL
is set and the sender identity is verified.
"""

import os

from common import log_info

SES_FROM_EMAIL = os.environ.get('SES_FROM_EMAIL', '')


def lambda_handler(event, context):
    """Pass the report result through; notification is not implemented yet."""
    log_info('Notifier invoked', event_keys=list(event.keys()), reportId=event.get('reportId'))
    return {
        'notified': False,
        'reason': 'Notification not configured',
        'reportId': event.get('reportId'),
    }
