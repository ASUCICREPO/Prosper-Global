"""Aggregator Lambda — groups extracted data by location and computes aggregate statistics."""

import json
import logging
import os
import re
from collections import defaultdict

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


def _make_location_slug(location):
    """Build a URL-safe slug from a location name."""
    slug = location.lower().strip()
    slug = re.sub(r'[^a-z0-9\s-]', '', slug)
    slug = re.sub(r'[\s]+', '-', slug)
    slug = re.sub(r'-+', '-', slug).strip('-')
    return slug or 'unknown'


def _scan_extracted_assessments(table):
    """Scan DynamoDB for all assessments with status 'extracted'."""
    items = []
    scan_kwargs = {
        'FilterExpression': '#s = :status',
        'ExpressionAttributeNames': {'#s': 'status'},
        'ExpressionAttributeValues': {':status': 'extracted'},
    }
    while True:
        response = table.scan(**scan_kwargs)
        items.extend(response.get('Items', []))
        last_key = response.get('LastEvaluatedKey')
        if not last_key:
            break
        scan_kwargs['ExclusiveStartKey'] = last_key
    return items


def lambda_handler(event, context):
    """Aggregate extracted assessment data by location.

    Scans DynamoDB for assessments with status='extracted', reads their
    extracted JSON from S3, groups by location, computes aggregate
    statistics, and writes per-location and all-locations JSON to S3.

    Event (Step Functions pipeline):
        {
            "assessmentId": "...",
            "extractedS3Key": "work/.../extracted.json",
            ...
        }

    Returns:
        {
            "locations": [{"name": "...", "assessmentCount": N, "topNeeds": [...]}],
            "totalLocations": N
        }
    """
    logger.info(json.dumps({'message': 'Aggregator invoked', 'event_keys': list(event.keys())}))

    try:
        if not ASSESSMENTS_TABLE:
            raise ValueError('ASSESSMENTS_TABLE environment variable not set')
        if not BUCKET_NAME:
            raise ValueError('BUCKET_NAME environment variable not set')

        table = dynamodb.Table(ASSESSMENTS_TABLE)

        # Scan for all extracted assessments
        assessments = _scan_extracted_assessments(table)
        logger.info(json.dumps({
            'message': 'Found extracted assessments',
            'count': len(assessments),
        }))

        if not assessments:
            logger.info(json.dumps({'message': 'No extracted assessments found'}))
            return {
                'locations': [],
                'totalLocations': 0,
            }

        # Read full extracted data from S3 for each assessment
        location_groups = defaultdict(list)
        for assessment in assessments:
            assessment_id = assessment.get('assessmentId', '')
            extracted_key = f'work/{assessment_id}/extracted.json'
            try:
                obj = s3_client.get_object(Bucket=BUCKET_NAME, Key=extracted_key)
                extracted = json.loads(obj['Body'].read().decode('utf-8'))
                location = extracted.get('location', 'Unknown')
                location_groups[location].append({
                    'assessmentId': assessment_id,
                    'data': extracted,
                })
            except Exception as read_err:
                logger.warning(json.dumps({
                    'message': 'Failed to read extracted data',
                    'assessmentId': assessment_id,
                    'error': str(read_err),
                }))
                continue

        # Aggregate statistics per location
        location_summaries = []
        for location, group in location_groups.items():
            location_slug = _make_location_slug(location)
            assessment_count = len(group)

            # Aggregate needs by category with counts
            category_counts = defaultdict(int)
            severity_counts = {'critical': 0, 'high': 0, 'medium': 0, 'low': 0}
            demographics_totals = {
                'totalMentioned': 0,
                'children': 0,
                'women': 0,
                'elderly': 0,
                'disabled': 0,
            }
            all_key_quotes = []
            all_urgent_issues = []
            all_recommendations = []

            for item in group:
                data = item['data']

                # Count need categories and severity
                for need in data.get('needs', []):
                    category = need.get('category', 'other')
                    category_counts[category] += 1
                    severity = need.get('severity', 'low')
                    if severity in severity_counts:
                        severity_counts[severity] += 1

                # Sum demographics
                demographics = data.get('demographics', {})
                for key in demographics_totals:
                    val = demographics.get(key, 0)
                    if isinstance(val, (int, float)):
                        demographics_totals[key] += int(val)

                # Collect quotes, issues, recommendations
                all_key_quotes.extend(data.get('keyQuotes', []))
                all_urgent_issues.extend(data.get('urgentIssues', []))
                all_recommendations.extend(data.get('recommendations', []))

            # Top 3 need categories by count
            sorted_categories = sorted(
                category_counts.items(), key=lambda x: x[1], reverse=True,
            )
            top_needs = [cat for cat, _ in sorted_categories[:3]]

            location_summary = {
                'name': location,
                'slug': location_slug,
                'assessmentCount': assessment_count,
                'topNeeds': top_needs,
                'categoryBreakdown': dict(category_counts),
                'severityDistribution': severity_counts,
                'demographics': demographics_totals,
                'keyQuotes': all_key_quotes[:10],
                'urgentIssues': list(set(all_urgent_issues)),
                'recommendations': list(set(all_recommendations)),
            }
            location_summaries.append(location_summary)

            # Write per-location JSON to S3
            per_location_key = f'work/aggregated/{location_slug}.json'
            s3_client.put_object(
                Bucket=BUCKET_NAME,
                Key=per_location_key,
                Body=json.dumps(location_summary, indent=2).encode('utf-8'),
                ContentType='application/json',
            )
            logger.info(json.dumps({
                'message': 'Per-location aggregate written',
                'location': location,
                'slug': location_slug,
                's3Key': per_location_key,
                'assessmentCount': assessment_count,
            }))

        # Write all-locations summary to S3
        all_locations_data = {
            'totalLocations': len(location_summaries),
            'totalAssessments': sum(
                loc['assessmentCount'] for loc in location_summaries
            ),
            'locations': location_summaries,
        }
        all_locations_key = 'work/aggregated/all-locations.json'
        s3_client.put_object(
            Bucket=BUCKET_NAME,
            Key=all_locations_key,
            Body=json.dumps(all_locations_data, indent=2).encode('utf-8'),
            ContentType='application/json',
        )
        logger.info(json.dumps({
            'message': 'All-locations summary written',
            's3Key': all_locations_key,
            'totalLocations': len(location_summaries),
        }))

        # Batch update all processed assessments to status='aggregated'
        processed_ids = []
        for group in location_groups.values():
            for item in group:
                aid = item['assessmentId']
                try:
                    table.update_item(
                        Key={'assessmentId': aid},
                        UpdateExpression='SET #s = :s',
                        ExpressionAttributeNames={'#s': 'status'},
                        ExpressionAttributeValues={':s': 'aggregated'},
                    )
                    processed_ids.append(aid)
                except Exception as update_err:
                    logger.warning(json.dumps({
                        'message': 'Failed to update assessment status',
                        'assessmentId': aid,
                        'error': str(update_err),
                    }))

        logger.info(json.dumps({
            'message': 'Aggregation complete',
            'processedCount': len(processed_ids),
            'locationCount': len(location_summaries),
        }))

        return {
            'locations': [
                {
                    'name': loc['name'],
                    'assessmentCount': loc['assessmentCount'],
                    'topNeeds': loc['topNeeds'],
                }
                for loc in location_summaries
            ],
            'totalLocations': len(location_summaries),
        }
    except Exception as e:
        logger.error(json.dumps({'message': 'Aggregation failed', 'error': str(e)}))
        raise
