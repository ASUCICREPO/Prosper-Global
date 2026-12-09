#!/bin/bash
# ACoRN — Destroy
# Removes all deployed infrastructure and optionally all data.
# Runs locally — uses CDK destroy via CloudFormation directly (no CodeBuild needed).

set -e

# ─── Configuration ──────────────────────────────────────────────────────────
STACK_PREFIX="Acorn"
CODEBUILD_PROJECT_NAME="acorn-deployment"
ROLE_NAME="acorn-codebuild-role"
PREFIX="acorn"
FULL_CLEANUP=false

if [[ "${1:-}" == "--full" ]]; then
  FULL_CLEANUP=true
fi

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
NC='\033[0m'

print_status() { echo -e "${BLUE}[INFO]${NC} $1"; }
print_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
print_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

# ─── Pre-flight ─────────────────────────────────────────────────────────────
echo "============================================"
echo "  ACoRN — DESTROY"
echo "============================================"
echo ""

command -v aws >/dev/null 2>&1 || print_error "AWS CLI not found."

AWS_REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region 2>/dev/null || echo "us-east-1")}}
ACCOUNT=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) || \
  print_error "AWS credentials not configured."

print_status "Account: $ACCOUNT | Region: $AWS_REGION"
echo ""

if [ "$FULL_CLEANUP" = true ]; then
  echo -e "${RED}⚠️  FULL CLEANUP MODE${NC}"
  echo "    This will PERMANENTLY DELETE everything including:"
  echo "    - All CloudFormation stacks"
  echo "    - DynamoDB tables (assessments, programs, token-map)"
  echo "    - S3 buckets (audio files, transcriptions, reports)"
  echo "    - The KMS key (scheduled for deletion after a 7-day waiting period)"
  echo "    - The Cognito user pool (all user accounts)"
  echo "    - CodeBuild project, IAM role and deployment source bucket"
  echo ""
  echo "    THIS CANNOT BE UNDONE."
  echo ""
  read -p "Type 'delete everything' to confirm: " CONFIRM
  if [ "$CONFIRM" != "delete everything" ]; then
    echo "Cancelled."
    exit 0
  fi
else
  echo "  Safe mode: stacks removed but data-bearing resources are preserved."
  echo "  DynamoDB tables, S3 buckets, and Cognito pools will be retained."
  echo ""
  echo "  Use './destroy.sh --full' to delete everything (including data)."
  echo ""
  read -p "Type 'destroy' to confirm: " CONFIRM
  if [ "$CONFIRM" != "destroy" ]; then
    echo "Cancelled."
    exit 0
  fi
fi

# ─── Full cleanup: capture this deployment's retained resources ────────────
# CDK auto-generates physical names for these resources (no fixed "acorn"/"Acorn" prefix
# we can safely guess at), and several of them (S3 buckets, DynamoDB tables, the KMS key,
# the Cognito user pool) have RemovalPolicy.RETAIN, so they survive stack deletion. Read
# their exact physical names from AcornCoreStack's resources now, before it is deleted —
# scoped to this one deployment, never a global account-wide name scan.
FOUND_BUCKETS=""
FOUND_TABLES=""
FOUND_KEY_ID=""
FOUND_POOL_ID=""
if [ "$FULL_CLEANUP" = true ]; then
  echo ""
  print_status "Recording this deployment's retained resources (from ${STACK_PREFIX}CoreStack)..."
  CORE_STACK="${STACK_PREFIX}CoreStack"
  if aws cloudformation describe-stacks --stack-name "$CORE_STACK" --region "$AWS_REGION" >/dev/null 2>&1; then
    FOUND_BUCKETS=$(aws cloudformation list-stack-resources --stack-name "$CORE_STACK" --region "$AWS_REGION" \
      --query "StackResourceSummaries[?ResourceType=='AWS::S3::Bucket'].PhysicalResourceId" --output text 2>/dev/null || echo "")
    FOUND_TABLES=$(aws cloudformation list-stack-resources --stack-name "$CORE_STACK" --region "$AWS_REGION" \
      --query "StackResourceSummaries[?contains(ResourceType,'DynamoDB')].PhysicalResourceId" --output text 2>/dev/null || echo "")
    FOUND_KEY_ID=$(aws cloudformation list-stack-resources --stack-name "$CORE_STACK" --region "$AWS_REGION" \
      --query "StackResourceSummaries[?ResourceType=='AWS::KMS::Key'].PhysicalResourceId" --output text 2>/dev/null || echo "")
    FOUND_POOL_ID=$(aws cloudformation list-stack-resources --stack-name "$CORE_STACK" --region "$AWS_REGION" \
      --query "StackResourceSummaries[?ResourceType=='AWS::Cognito::UserPool'].PhysicalResourceId" --output text 2>/dev/null || echo "")
    echo "  Buckets: ${FOUND_BUCKETS:-none found}"
    echo "  Tables: ${FOUND_TABLES:-none found}"
    echo "  KMS key: ${FOUND_KEY_ID:-none found}"
    echo "  Cognito pool: ${FOUND_POOL_ID:-none found}"
  else
    echo "  $CORE_STACK does not exist; nothing to record (resources may already be gone)."
  fi
fi

# ─── Destroy CloudFormation stacks ──────────────────────────────────────────
echo ""
print_status "Destroying CloudFormation stacks..."

# Destroy in reverse dependency order: Whisper and Api → Hosting → Core
for CURRENT_STACK in "${STACK_PREFIX}WhisperStack" "${STACK_PREFIX}ApiStack" "${STACK_PREFIX}HostingStack" "${STACK_PREFIX}CoreStack"; do
  STACK_STATUS=$(aws cloudformation describe-stacks --stack-name "$CURRENT_STACK" --region "$AWS_REGION" \
    --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo "DOES_NOT_EXIST")

  if [ "$STACK_STATUS" = "DOES_NOT_EXIST" ]; then
    echo "  $CURRENT_STACK does not exist. Skipping."
    continue
  fi

  if [ "$STACK_STATUS" = "ROLLBACK_FAILED" ] || [ "$STACK_STATUS" = "DELETE_FAILED" ]; then
    echo "  $CURRENT_STACK in $STACK_STATUS state. Force-deleting..."
    FAILED_RESOURCES=$(aws cloudformation list-stack-resources --stack-name "$CURRENT_STACK" --region "$AWS_REGION" \
      --query "StackResourceSummaries[?ResourceStatus=='DELETE_FAILED' || ResourceStatus=='DELETE_SKIPPED'].LogicalResourceId" --output text 2>/dev/null || echo "")
    if [ -n "$FAILED_RESOURCES" ]; then
      echo "  Retaining failed resources: $FAILED_RESOURCES"
      aws cloudformation delete-stack --stack-name "$CURRENT_STACK" --region "$AWS_REGION" \
        --retain-resources $FAILED_RESOURCES 2>/dev/null || true
    else
      aws cloudformation delete-stack --stack-name "$CURRENT_STACK" --region "$AWS_REGION" 2>/dev/null || true
    fi
    echo "  Waiting for $CURRENT_STACK deletion..."
    aws cloudformation wait stack-delete-complete --stack-name "$CURRENT_STACK" --region "$AWS_REGION" 2>/dev/null || true

    # If still stuck, retain ALL remaining resources
    POST_STATUS=$(aws cloudformation describe-stacks --stack-name "$CURRENT_STACK" --region "$AWS_REGION" \
      --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo "DELETED")
    if [ "$POST_STATUS" = "DELETE_FAILED" ]; then
      echo "  Still stuck. Retaining ALL remaining resources..."
      ALL_RESOURCES=$(aws cloudformation list-stack-resources --stack-name "$CURRENT_STACK" --region "$AWS_REGION" \
        --query "StackResourceSummaries[?ResourceStatus!='DELETE_COMPLETE'].LogicalResourceId" --output text 2>/dev/null || echo "")
      if [ -n "$ALL_RESOURCES" ]; then
        aws cloudformation delete-stack --stack-name "$CURRENT_STACK" --region "$AWS_REGION" \
          --retain-resources $ALL_RESOURCES 2>/dev/null || true
        aws cloudformation wait stack-delete-complete --stack-name "$CURRENT_STACK" --region "$AWS_REGION" 2>/dev/null || true
      fi
    fi
  elif [ "$STACK_STATUS" = "ROLLBACK_COMPLETE" ]; then
    echo "  $CURRENT_STACK in ROLLBACK_COMPLETE. Deleting..."
    aws cloudformation delete-stack --stack-name "$CURRENT_STACK" --region "$AWS_REGION" 2>/dev/null || true
    aws cloudformation wait stack-delete-complete --stack-name "$CURRENT_STACK" --region "$AWS_REGION" 2>/dev/null || true
  else
    echo "  Destroying $CURRENT_STACK..."
    aws cloudformation delete-stack --stack-name "$CURRENT_STACK" --region "$AWS_REGION"
    echo "  Waiting for $CURRENT_STACK deletion..."
    aws cloudformation wait stack-delete-complete --stack-name "$CURRENT_STACK" --region "$AWS_REGION" 2>/dev/null || {
      echo "  ⚠️  $CURRENT_STACK deletion timed out or failed. Check AWS Console."
    }
  fi

  # Verify
  FINAL_STATUS=$(aws cloudformation describe-stacks --stack-name "$CURRENT_STACK" --region "$AWS_REGION" \
    --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo "DELETED")
  if [ "$FINAL_STATUS" = "DELETED" ] || [ "$FINAL_STATUS" = "DOES_NOT_EXIST" ]; then
    print_success "$CURRENT_STACK deleted"
  else
    echo "  ⚠️  $CURRENT_STACK status: $FINAL_STATUS (may need manual cleanup)"
  fi
done

# ─── Full cleanup: delete retained resources ────────────────────────────────
CLEANUP_FAILURES=0
if [ "$FULL_CLEANUP" = true ]; then
  echo ""
  print_status "Cleaning up this deployment's retained resources..."

  # Determine python command
  PYTHON_CMD="python3"
  if ! command -v python3 >/dev/null 2>&1; then
    PYTHON_CMD="python"
  fi

  # Delete exactly the S3 buckets captured from AcornCoreStack before it was destroyed
  # (must empty first, including versions). Never a wider account-wide name scan — that
  # could delete another deployment's or another team's bucket.
  echo ""
  echo "  → S3 Buckets"
  if [ -z "$FOUND_BUCKETS" ]; then
    echo "    none recorded — skipping"
  fi
  for BUCKET in $FOUND_BUCKETS; do
    echo "    Emptying $BUCKET..."
    if $PYTHON_CMD -c "
import boto3
from botocore.exceptions import ClientError
s3 = boto3.client('s3', region_name='$AWS_REGION')
bucket = '$BUCKET'
try:
    paginator = s3.get_paginator('list_object_versions')
    for page in paginator.paginate(Bucket=bucket):
        objects = []
        for v in page.get('Versions', []):
            objects.append({'Key': v['Key'], 'VersionId': v['VersionId']})
        for d in page.get('DeleteMarkers', []):
            objects.append({'Key': d['Key'], 'VersionId': d['VersionId']})
        if objects:
            s3.delete_objects(Bucket=bucket, Delete={'Objects': objects})
    s3.delete_bucket(Bucket=bucket)
    print(f'    ✓ Deleted {bucket}')
except ClientError as e:
    # A DESTROY-policy bucket (e.g. the access-logs bucket) is already gone by the time we get
    # here: CDK's own auto-delete-objects custom resource removed it when its stack was deleted.
    # That's success, not a failure to report.
    if e.response.get('Error', {}).get('Code') == 'NoSuchBucket':
        print(f'    ✓ {bucket} already deleted (removed with its stack)')
    else:
        print(f'    ⚠️  {bucket}: {e}')
        raise SystemExit(1)
except Exception as e:
    print(f'    ⚠️  {bucket}: {e}')
    raise SystemExit(1)
" 2>&1; then
      :
    else
      echo "    (failed — may need manual cleanup)"
      CLEANUP_FAILURES=$((CLEANUP_FAILURES + 1))
    fi
  done

  # Delete exactly the DynamoDB tables captured from AcornCoreStack (assessments, programs,
  # token-map — the token-map table holds PII, so this must not silently no-op).
  echo ""
  echo "  → DynamoDB Tables"
  if [ -z "$FOUND_TABLES" ]; then
    echo "    none recorded — skipping"
  fi
  for TABLE in $FOUND_TABLES; do
    echo "    Deleting: $TABLE"
    if aws dynamodb delete-table --table-name "$TABLE" --region "$AWS_REGION" >/dev/null 2>&1; then
      echo "    ✓ Deleted $TABLE"
    else
      echo "    ⚠️  Could not delete $TABLE (may need manual cleanup)"
      CLEANUP_FAILURES=$((CLEANUP_FAILURES + 1))
    fi
  done

  # Delete the Cognito user pool captured from AcornCoreStack
  echo ""
  echo "  → Cognito User Pool"
  if [ -z "$FOUND_POOL_ID" ]; then
    echo "    none recorded — skipping"
  fi
  for POOL_ID in $FOUND_POOL_ID; do
    echo "    Deleting pool: $POOL_ID"
    DOMAIN=$(aws cognito-idp describe-user-pool --user-pool-id "$POOL_ID" --region "$AWS_REGION" \
      --query 'UserPool.Domain' --output text 2>/dev/null || echo "")
    if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "None" ]; then
      aws cognito-idp delete-user-pool-domain --user-pool-id "$POOL_ID" --domain "$DOMAIN" --region "$AWS_REGION" 2>/dev/null || true
    fi
    if aws cognito-idp delete-user-pool --user-pool-id "$POOL_ID" --region "$AWS_REGION" >/dev/null 2>&1; then
      echo "    ✓ Deleted $POOL_ID"
    else
      echo "    ⚠️  Could not delete $POOL_ID (may need manual cleanup)"
      CLEANUP_FAILURES=$((CLEANUP_FAILURES + 1))
    fi
  done

  # Schedule deletion of the KMS key captured from AcornCoreStack. KMS keys cannot be
  # deleted immediately — 7 days is the AWS minimum waiting period.
  echo ""
  echo "  → KMS Key"
  if [ -z "$FOUND_KEY_ID" ]; then
    echo "    none recorded — skipping"
  fi
  for KEY_ID in $FOUND_KEY_ID; do
    echo "    Scheduling deletion of key: $KEY_ID (7-day waiting period, the AWS minimum)"
    if aws kms schedule-key-deletion --key-id "$KEY_ID" --pending-window-in-days 7 --region "$AWS_REGION" >/dev/null 2>&1; then
      echo "    ✓ Deletion scheduled for $KEY_ID (will be deleted in 7 days)"
    else
      echo "    ⚠️  Could not schedule deletion for $KEY_ID (may need manual cleanup)"
      CLEANUP_FAILURES=$((CLEANUP_FAILURES + 1))
    fi
  done

  # Delete CloudWatch log groups (Lambda and pipeline logs; not data-bearing, so still
  # matched by name prefix — a stray match here is a missing log, not lost PII)
  echo ""
  echo "  → CloudWatch Log Groups"
  LOG_GROUPS=$(MSYS_NO_PATHCONV=1 aws logs describe-log-groups \
    --region "$AWS_REGION" --output text \
    --query "logGroups[?contains(logGroupName,'${PREFIX}') || contains(logGroupName,'Acorn')].logGroupName" 2>/dev/null | tr '\t' '\n')
  for LG in $LOG_GROUPS; do
    if [ -n "$LG" ]; then
      echo "    Deleting: $LG"
      MSYS_NO_PATHCONV=1 aws logs delete-log-group --log-group-name "$LG" --region "$AWS_REGION" 2>/dev/null || true
    fi
  done

  if [ "$CLEANUP_FAILURES" -eq 0 ]; then
    print_success "Full resource cleanup complete"
  else
    echo -e "  ${RED}⚠️  $CLEANUP_FAILURES resource(s) could not be deleted — see warnings above.${NC}"
  fi
fi

# ─── Clean up CodeBuild project ─────────────────────────────────────────────
echo ""
print_status "Removing CodeBuild project..."
aws codebuild delete-project --name "$CODEBUILD_PROJECT_NAME" --region "$AWS_REGION" 2>/dev/null && \
  print_success "CodeBuild project deleted" || echo "  (not found)"

# Deployment source packages uploaded by deploy.sh (code only, no data)
SOURCE_BUCKET="acorn-deploy-source-${ACCOUNT}-${AWS_REGION}"
if aws s3api head-bucket --bucket "$SOURCE_BUCKET" >/dev/null 2>&1; then
  aws s3 rm "s3://$SOURCE_BUCKET" --recursive --only-show-errors 2>/dev/null || true
  aws s3api delete-bucket --bucket "$SOURCE_BUCKET" --region "$AWS_REGION" 2>/dev/null &&     echo "  ✓ Deployment source bucket deleted ($SOURCE_BUCKET)" || echo "  - $SOURCE_BUCKET could not be deleted"
fi

# ─── Clean up IAM Role ──────────────────────────────────────────────────────
echo ""
print_status "Removing IAM role: $ROLE_NAME"
if aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  # Detach managed policies
  POLICIES=$(aws iam list-attached-role-policies --role-name "$ROLE_NAME" \
    --query "AttachedPolicies[].PolicyArn" --output text 2>/dev/null || echo "")
  for POLICY_ARN in $POLICIES; do
    aws iam detach-role-policy --role-name "$ROLE_NAME" --policy-arn "$POLICY_ARN" 2>/dev/null || true
  done
  # Delete inline policies
  INLINE=$(aws iam list-role-policies --role-name "$ROLE_NAME" \
    --query "PolicyNames" --output text 2>/dev/null || echo "")
  for POLICY_NAME in $INLINE; do
    aws iam delete-role-policy --role-name "$ROLE_NAME" --policy-name "$POLICY_NAME" 2>/dev/null || true
  done
  # Delete role
  aws iam delete-role --role-name "$ROLE_NAME" 2>/dev/null && \
    print_success "IAM role deleted" || echo "  ⚠️  Could not delete role"
else
  echo "  (role not found)"
fi

# ─── Clean up deployment log group ──────────────────────────────────────────
MSYS_NO_PATHCONV=1 aws logs delete-log-group \
  --log-group-name "/aws/codebuild/$CODEBUILD_PROJECT_NAME" \
  --region "$AWS_REGION" 2>/dev/null || true

# ─── Done ───────────────────────────────────────────────────────────────────
echo ""
echo "============================================"
if [ "$FULL_CLEANUP" = true ]; then
  if [ "$CLEANUP_FAILURES" -eq 0 ]; then
    echo "  ✓ Full destruction complete."
    echo "    All resources and data have been removed (the KMS key is scheduled for"
    echo "    deletion in 7 days, the AWS minimum waiting period)."
  else
    echo "  ⚠️  Full destruction finished with $CLEANUP_FAILURES resource(s) NOT deleted."
    echo "    Check the warnings above and clean those up manually in the AWS console."
  fi
else
  echo "  ✓ Stacks destroyed (data preserved)."
  echo "    Retained resources (tables, buckets, pool) still exist, under new"
  echo "    CDK-generated names — a fresh deploy will NOT conflict with them, but it will"
  echo "    create brand-new, empty resources while the old ones keep costing money."
  echo ""
  echo "    ⚠️  Run './destroy.sh --full' to delete the old resources, or remove them"
  echo "    manually, before they run up further storage cost."
fi
echo "============================================"
echo ""
