"""Report Generator Lambda — creates HTML dashboards and serves reports via API."""

import json
import logging
import os
import time
from datetime import datetime, timezone

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

BUCKET_NAME = os.environ.get('BUCKET_NAME', '')
ASSESSMENTS_TABLE = os.environ.get('ASSESSMENTS_TABLE', '')
ALLOWED_ORIGINS = os.environ.get('ALLOWED_ORIGINS', 'http://localhost:3000')

s3_client = boto3.client('s3')
dynamodb = boto3.resource('dynamodb')

CORS_HEADERS = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.split(',')[0] if ALLOWED_ORIGINS else '*',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'OPTIONS,POST,GET',
}

SEVERITY_COLORS = {
    'critical': '#dc2626',
    'high': '#f97316',
    'medium': '#eab308',
    'low': '#22c55e',
}


def _build_html_dashboard(data, report_id, generated_at):
    """Build a complete HTML dashboard with inline CSS."""
    locations = data.get('locations', [])
    total_locations = data.get('totalLocations', 0)
    total_assessments = data.get('totalAssessments', 0)

    # Build location cards HTML
    location_cards = ''
    for loc in locations:
        # Need category badges
        needs_html = ''
        breakdown = loc.get('categoryBreakdown', {})
        for category, count in sorted(
            breakdown.items(), key=lambda x: x[1], reverse=True,
        ):
            needs_html += (
                '<span style="display:inline-block;padding:4px 12px;margin:4px;'
                'border-radius:16px;background:#e0e7ff;color:#3730a3;font-size:13px;">'
                f'{category} ({count})</span>'
            )

        # Severity badges
        severity_html = ''
        for sev in ('critical', 'high', 'medium', 'low'):
            color = SEVERITY_COLORS[sev]
            count = loc.get('severityDistribution', {}).get(sev, 0)
            if count > 0:
                severity_html += (
                    '<span style="display:inline-block;padding:4px 12px;margin:4px;'
                    f'border-radius:16px;background:{color};color:#fff;font-size:13px;'
                    f'font-weight:600;">{sev.title()} ({count})</span>'
                )

        # Demographics table
        demo = loc.get('demographics', {})
        demo_rows = ''
        for label, key in [
            ('Total Mentioned', 'totalMentioned'),
            ('Children', 'children'),
            ('Women', 'women'),
            ('Elderly', 'elderly'),
            ('Disabled', 'disabled'),
        ]:
            val = demo.get(key, 0)
            demo_rows += (
                '<tr>'
                '<td style="padding:6px 12px;border-bottom:1px solid #f1f5f9;'
                f'font-size:13px;">{label}</td>'
                '<td style="padding:6px 12px;text-align:right;border-bottom:'
                f'1px solid #f1f5f9;font-size:13px;">{val}</td>'
                '</tr>'
            )
        demo_html = (
            '<table style="width:100%;border-collapse:collapse;margin:12px 0;">'
            '<tr style="background:#f1f5f9;">'
            '<th style="padding:8px 12px;text-align:left;border-bottom:1px solid '
            '#e2e8f0;font-size:13px;">Group</th>'
            '<th style="padding:8px 12px;text-align:right;border-bottom:1px solid '
            '#e2e8f0;font-size:13px;">Count</th>'
            f'</tr>{demo_rows}</table>'
        )

        # Key quotes
        quotes_html = ''
        for quote in loc.get('keyQuotes', [])[:5]:
            safe_quote = str(quote).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
            quotes_html += (
                '<blockquote style="margin:8px 0;padding:8px 16px;border-left:'
                '3px solid #6366f1;background:#f8fafc;font-style:italic;color:'
                f'#475569;font-size:13px;">&ldquo;{safe_quote}&rdquo;</blockquote>'
            )

        # Urgent issues
        urgent_html = ''
        urgent_issues = loc.get('urgentIssues', [])
        if urgent_issues:
            issue_items = ''
            for issue in urgent_issues[:5]:
                safe_issue = str(issue).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
                issue_items += (
                    f'<li style="color:#475569;font-size:13px;margin:4px 0;">'
                    f'{safe_issue}</li>'
                )
            urgent_html = (
                '<div style="margin:12px 0;">'
                '<strong style="color:#dc2626;font-size:14px;">Urgent Issues</strong>'
                f'<ul style="margin:4px 0;padding-left:20px;">{issue_items}</ul>'
                '</div>'
            )

        loc_name = str(loc.get('name', 'Unknown')).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
        loc_count = loc.get('assessmentCount', 0)

        location_cards += (
            '<div style="background:#fff;border-radius:12px;padding:24px;margin:16px 0;'
            'box-shadow:0 1px 3px rgba(0,0,0,0.1);border:1px solid #e2e8f0;">'
            '<div style="display:flex;justify-content:space-between;align-items:center;'
            'margin-bottom:16px;">'
            f'<h2 style="margin:0;color:#1e293b;font-size:20px;">{loc_name}</h2>'
            '<span style="background:#dbeafe;color:#1e40af;padding:4px 12px;'
            'border-radius:12px;font-size:13px;font-weight:600;">'
            f'{loc_count} assessment(s)</span></div>'
            '<div style="margin-bottom:16px;">'
            '<h3 style="margin:0 0 8px;color:#475569;font-size:15px;">Identified Needs</h3>'
            f'<div>{needs_html}</div></div>'
            '<div style="margin-bottom:16px;">'
            '<h3 style="margin:0 0 8px;color:#475569;font-size:15px;">Severity Distribution</h3>'
            f'<div>{severity_html}</div></div>'
            '<div style="margin-bottom:16px;">'
            '<h3 style="margin:0 0 8px;color:#475569;font-size:15px;">Demographics</h3>'
            f'{demo_html}</div>'
            f'{urgent_html}'
            '<div style="margin-top:12px;">'
            '<h3 style="margin:0 0 8px;color:#475569;font-size:15px;">Key Quotes</h3>'
            f'{quotes_html if quotes_html else "<p style=color:#94a3b8;font-size:13px;>No quotes available.</p>"}'
            '</div></div>'
        )

    no_data_msg = (
        '<div style="text-align:center;padding:48px;color:#94a3b8;font-size:16px;">'
        'No location data available.</div>'
    )

    html = (
        '<!DOCTYPE html>\n'
        '<html lang="en">\n<head>\n'
        '    <meta charset="UTF-8">\n'
        '    <meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
        '    <title>ACoRN Humanitarian Needs Dashboard</title>\n'
        '</head>\n'
        '<body style="margin:0;padding:0;background:#f8fafc;font-family:'
        "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',"
        "Arial,sans-serif;color:#1e293b;\">\n"
        '    <header style="background:linear-gradient(135deg,#1e40af,#6366f1);'
        'color:#fff;padding:32px 24px;text-align:center;">\n'
        '        <h1 style="margin:0 0 8px;font-size:28px;font-weight:700;">'
        'ACoRN Humanitarian Needs Dashboard</h1>\n'
        '        <p style="margin:0;opacity:0.9;font-size:15px;">'
        'Assessment Coordination for Response and Needs</p>\n'
        '    </header>\n'
        '    <main style="max-width:960px;margin:0 auto;padding:24px;">\n'
        '        <div style="display:flex;gap:16px;margin-bottom:24px;flex-wrap:wrap;">\n'
        '            <div style="flex:1;min-width:200px;background:#fff;border-radius:12px;'
        'padding:20px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,0.1);'
        'border:1px solid #e2e8f0;">\n'
        f'                <div style="font-size:32px;font-weight:700;color:#6366f1;">'
        f'{total_locations}</div>\n'
        '                <div style="color:#64748b;font-size:14px;margin-top:4px;">'
        'Locations Assessed</div>\n'
        '            </div>\n'
        '            <div style="flex:1;min-width:200px;background:#fff;border-radius:12px;'
        'padding:20px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,0.1);'
        'border:1px solid #e2e8f0;">\n'
        f'                <div style="font-size:32px;font-weight:700;color:#6366f1;">'
        f'{total_assessments}</div>\n'
        '                <div style="color:#64748b;font-size:14px;margin-top:4px;">'
        'Total Assessments</div>\n'
        '            </div>\n'
        '            <div style="flex:1;min-width:200px;background:#fff;border-radius:12px;'
        'padding:20px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,0.1);'
        'border:1px solid #e2e8f0;">\n'
        '                <div style="font-size:14px;color:#64748b;">Generated</div>\n'
        '                <div style="font-size:15px;font-weight:600;color:#1e293b;'
        f'margin-top:4px;">{generated_at}</div>\n'
        '            </div>\n'
        '        </div>\n'
        f'        {location_cards if location_cards else no_data_msg}\n'
        '    </main>\n'
        '    <footer style="text-align:center;padding:24px;color:#94a3b8;font-size:13px;'
        'border-top:1px solid #e2e8f0;margin-top:32px;">\n'
        f'        <p style="margin:0;">ACoRN Needs Dashboard &mdash; Report {report_id}'
        f' &mdash; Generated {generated_at}</p>\n'
        '    </footer>\n'
        '</body>\n</html>'
    )

    return html


def _handle_list_reports():
    """Handle GET /reports — list all generated reports."""
    try:
        response = s3_client.list_objects_v2(
            Bucket=BUCKET_NAME,
            Prefix='reports/',
        )

        reports = []
        for obj in response.get('Contents', []):
            key = obj.get('Key', '')
            if key == 'reports/' or not key.endswith('.html'):
                continue
            report_id = key.replace('reports/', '').replace('.html', '')
            last_modified = obj.get('LastModified', '')
            reports.append({
                'reportId': report_id,
                'key': key,
                'lastModified': (
                    last_modified.isoformat()
                    if hasattr(last_modified, 'isoformat')
                    else str(last_modified)
                ),
                'size': obj.get('Size', 0),
            })

        return {
            'statusCode': 200,
            'headers': CORS_HEADERS,
            'body': json.dumps({'reports': reports}),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Failed to list reports', 'error': str(e)}))
        return {
            'statusCode': 500,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': 'Internal server error'}),
        }


def _handle_get_report(report_id):
    """Handle GET /reports/{reportId} — return single report HTML."""
    try:
        s3_key = f'reports/{report_id}.html'
        obj = s3_client.get_object(Bucket=BUCKET_NAME, Key=s3_key)
        html_content = obj['Body'].read().decode('utf-8')

        headers = {**CORS_HEADERS, 'Content-Type': 'text/html'}
        return {
            'statusCode': 200,
            'headers': headers,
            'body': html_content,
        }
    except s3_client.exceptions.NoSuchKey:
        return {
            'statusCode': 404,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': f'Report {report_id} not found'}),
        }
    except Exception as e:
        logger.error(json.dumps({
            'message': 'Failed to get report',
            'error': str(e),
            'reportId': report_id,
        }))
        return {
            'statusCode': 500,
            'headers': CORS_HEADERS,
            'body': json.dumps({'message': 'Internal server error'}),
        }


def _handle_generate_report():
    """Handle Step Functions invocation — generate HTML dashboard report."""
    # Read aggregated data from S3
    all_locations_key = 'work/aggregated/all-locations.json'
    obj = s3_client.get_object(Bucket=BUCKET_NAME, Key=all_locations_key)
    data = json.loads(obj['Body'].read().decode('utf-8'))

    report_id = f'report-{int(time.time())}'
    generated_at = datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')

    # Build HTML dashboard
    html = _build_html_dashboard(data, report_id, generated_at)

    # Store HTML in S3 reports/ prefix (matches CDK IAM grants)
    report_s3_key = f'reports/{report_id}.html'
    s3_client.put_object(
        Bucket=BUCKET_NAME,
        Key=report_s3_key,
        Body=html.encode('utf-8'),
        ContentType='text/html',
    )

    logger.info(json.dumps({
        'message': 'Report HTML stored in S3',
        'reportId': report_id,
        's3Key': report_s3_key,
    }))

    # Store report metadata in DynamoDB
    if ASSESSMENTS_TABLE:
        table = dynamodb.Table(ASSESSMENTS_TABLE)
        location_names = [
            loc.get('name', '') for loc in data.get('locations', [])
        ]
        table.put_item(Item={
            'assessmentId': report_id,
            'type': 'report',
            'status': 'generated',
            'generatedAt': datetime.now(timezone.utc).isoformat() + 'Z',
            'reportS3Key': report_s3_key,
            'totalLocations': data.get('totalLocations', 0),
            'totalAssessments': data.get('totalAssessments', 0),
            'locations': location_names,
        })

        # Update all aggregated assessments to status='reported'
        scan_kwargs = {
            'FilterExpression': '#s = :status',
            'ExpressionAttributeNames': {'#s': 'status'},
            'ExpressionAttributeValues': {':status': 'aggregated'},
        }
        while True:
            response = table.scan(**scan_kwargs)
            for item in response.get('Items', []):
                try:
                    table.update_item(
                        Key={'assessmentId': item['assessmentId']},
                        UpdateExpression='SET #s = :s',
                        ExpressionAttributeNames={'#s': 'status'},
                        ExpressionAttributeValues={':s': 'reported'},
                    )
                except Exception as update_err:
                    logger.warning(json.dumps({
                        'message': 'Failed to update assessment status',
                        'assessmentId': item.get('assessmentId', ''),
                        'error': str(update_err),
                    }))
            if not response.get('LastEvaluatedKey'):
                break
            scan_kwargs['ExclusiveStartKey'] = response['LastEvaluatedKey']

    location_names = [
        loc.get('name', '') for loc in data.get('locations', [])
    ]

    logger.info(json.dumps({
        'message': 'Report generation complete',
        'reportId': report_id,
        'reportS3Key': report_s3_key,
        'locationCount': len(location_names),
    }))

    return {
        'reportId': report_id,
        'reportS3Key': report_s3_key,
        'locations': location_names,
    }


def lambda_handler(event, context):
    """Generate HTML analytics dashboards or serve reports via API.

    Three modes:
    1. Step Functions pipeline — generate report from aggregated data
    2. GET /reports — list all generated reports
    3. GET /reports/{reportId} — serve a specific report as HTML
    """
    logger.info(json.dumps({
        'message': 'Report generator invoked',
        'event_keys': list(event.keys()),
    }))

    try:
        # Handle CORS preflight
        if event.get('httpMethod') == 'OPTIONS':
            return {'statusCode': 200, 'headers': CORS_HEADERS, 'body': ''}

        # API Gateway mode — serve reports
        if event.get('httpMethod'):
            path_params = event.get('pathParameters') or {}
            report_id = path_params.get('reportId')

            if report_id:
                logger.info(json.dumps({
                    'message': 'Serving single report',
                    'reportId': report_id,
                }))
                return _handle_get_report(report_id)

            logger.info(json.dumps({'message': 'Listing reports'}))
            return _handle_list_reports()

        # Step Functions pipeline mode — generate report
        logger.info(json.dumps({'message': 'Generating report from pipeline'}))
        return _handle_generate_report()

    except Exception as e:
        logger.error(json.dumps({
            'message': 'Report generation failed',
            'error': str(e),
        }))
        # If API Gateway, return structured error
        if event.get('httpMethod'):
            return {
                'statusCode': 500,
                'headers': CORS_HEADERS,
                'body': json.dumps({'message': 'Internal server error'}),
            }
        # If Step Functions, re-raise for state machine error handling
        raise
