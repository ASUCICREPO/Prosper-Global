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
  echo "    - DynamoDB tables (assessments, token-map)"
  echo "    - S3 buckets (audio files, transcriptions, reports)"
  echo "    - Cognito user pools (all user accounts)"
  echo "    - Secrets Manager secrets"
  echo "    - CodeBuild project and IAM role"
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
if [ "$FULL_CLEANUP" = true ]; then
  echo ""
  print_status "Cleaning up retained resources..."

  # Determine python command
  PYTHON_CMD="python3"
  if ! command -v python3 >/dev/null 2>&1; then
    PYTHON_CMD="python"
  fi

  # Delete S3 buckets with acorn prefix (must empty first, including versions)
  echo ""
  echo "  → S3 Buckets"
  ACORN_BUCKETS=$(aws s3api list-buckets --query "Buckets[?starts_with(Name,'${PREFIX}')].Name" --output text 2>/dev/null || echo "")
  for BUCKET in $ACORN_BUCKETS; do
    echo "    Emptying $BUCKET..."
    $PYTHON_CMD -c "
import boto3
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
except Exception as e:
    print(f'    ⚠️  {bucket}: {e}')
" 2>&1 || echo "    (failed — may need manual cleanup)"
  done

  # Delete DynamoDB tables with acorn prefix
  echo ""
  echo "  → DynamoDB Tables"
  ACORN_TABLES=$(aws dynamodb list-tables --region "$AWS_REGION" \
    --query "TableNames[?starts_with(@,'${PREFIX}')]" --output text 2>/dev/null || echo "")
  for TABLE in $ACORN_TABLES; do
    echo "    Deleting: $TABLE"
    aws dynamodb delete-table --table-name "$TABLE" --region "$AWS_REGION" 2>/dev/null || echo "    (not found)"
  done

  # Delete Cognito user pools with acorn in name
  echo ""
  echo "  → Cognito User Pools"
  POOLS=$(aws cognito-idp list-user-pools --max-results 20 --region "$AWS_REGION" \
    --query "UserPools[?contains(Name,'${PREFIX}') || contains(Name,'Acorn')].Id" --output text 2>/dev/null || echo "")
  for POOL_ID in $POOLS; do
    echo "    Deleting pool: $POOL_ID"
    DOMAIN=$(aws cognito-idp describe-user-pool --user-pool-id "$POOL_ID" --region "$AWS_REGION" \
      --query 'UserPool.Domain' --output text 2>/dev/null || echo "")
    if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "None" ]; then
      aws cognito-idp delete-user-pool-domain --user-pool-id "$POOL_ID" --domain "$DOMAIN" --region "$AWS_REGION" 2>/dev/null || true
    fi
    aws cognito-idp delete-user-pool --user-pool-id "$POOL_ID" --region "$AWS_REGION" 2>/dev/null || true
  done

  # Delete CloudWatch log groups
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

  # Delete Amplify apps
  echo ""
  echo "  → Amplify Apps"
  AMPLIFY_APPS=$(aws amplify list-apps --region "$AWS_REGION" \
    --query "apps[?contains(name,'${PREFIX}') || contains(name,'Acorn')].appId" --output text 2>/dev/null || echo "")
  for APP_ID in $AMPLIFY_APPS; do
    echo "    Deleting Amplify app: $APP_ID"
    aws amplify delete-app --app-id "$APP_ID" --region "$AWS_REGION" 2>/dev/null || true
  done

  print_success "Full resource cleanup complete"
fi

# ─── Clean up Secrets Manager ───────────────────────────────────────────────
echo ""
print_status "Removing secrets from Secrets Manager..."
for SECRET_ID in "acorn/github-token"; do
  aws secretsmanager delete-secret \
    --secret-id "$SECRET_ID" \
    --force-delete-without-recovery \
    --region "$AWS_REGION" 2>/dev/null && echo "  ✓ $SECRET_ID" || echo "  - $SECRET_ID (not found)"
done

# ─── Clean up CodeBuild project ─────────────────────────────────────────────
echo ""
print_status "Removing CodeBuild project..."
aws codebuild delete-project --name "$CODEBUILD_PROJECT_NAME" --region "$AWS_REGION" 2>/dev/null && \
  print_success "CodeBuild project deleted" || echo "  (not found)"

# Remove any legacy PAT-based GitHub source credential
CRED_ARN=$(aws codebuild list-source-credentials --region "$AWS_REGION" \
  --query "sourceCredentialsInfos[?serverType=='GITHUB'].arn" --output text 2>/dev/null || echo "")
if [ -n "$CRED_ARN" ] && [ "$CRED_ARN" != "None" ]; then
  aws codebuild delete-source-credentials --arn "$CRED_ARN" --region "$AWS_REGION" 2>/dev/null || true
  echo "  ✓ Legacy GitHub source credential removed from CodeBuild"
fi

# On --full, remove the CodeConnections connection for a complete wipe.
if [ "$FULL_CLEANUP" = true ]; then
  CONNECTION_NAME="acorn-github"
  CONN_ARN=$(aws codeconnections list-connections --region "$AWS_REGION" \
    --query "Connections[?ConnectionName=='$CONNECTION_NAME'].ConnectionArn | [0]" \
    --output text 2>/dev/null || echo "")
  if [ -n "$CONN_ARN" ] && [ "$CONN_ARN" != "None" ]; then
    aws codeconnections delete-connection --connection-arn "$CONN_ARN" --region "$AWS_REGION" 2>/dev/null && \
      echo "  ✓ CodeConnections connection deleted ($CONNECTION_NAME)" || \
      echo "  - CodeConnections connection ($CONNECTION_NAME) could not be deleted"
  fi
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
  echo "  ✓ Full destruction complete."
  echo "    All resources and data have been removed."
else
  echo "  ✓ Stacks destroyed (data preserved)."
  echo "    Retained resources (tables, buckets, pools) still exist."
  echo ""
  echo "    ⚠️  Run './destroy.sh --full' to delete everything."
  echo "    Retained resources have fixed names that will conflict"
  echo "    with a fresh deployment."
fi
echo "============================================"
echo ""
