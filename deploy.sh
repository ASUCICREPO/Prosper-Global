#!/bin/bash
# ACoRN — Deployment via CodeBuild
# Creates a CodeBuild project and kicks off the build remotely. The build deploys the
# CDK stacks and publishes the website to S3 + CloudFront (see buildspec.yml).
# No local Node.js, CDK, or npm required — only AWS CLI.

set -euo pipefail

# ─── Configuration ──────────────────────────────────────────────────────────
STACK_PREFIX="Acorn"
CODEBUILD_PROJECT_NAME="acorn-deployment"

# Branch: use --branch flag, DEPLOY_BRANCH env var, or default to current branch
SOURCE_BRANCH=""
for arg in "$@"; do
  if [[ "$arg" == --branch=* ]]; then
    SOURCE_BRANCH="${arg#--branch=}"
  fi
done
SOURCE_BRANCH="${SOURCE_BRANCH:-${DEPLOY_BRANCH:-$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "main")}}"

# Auto-detect repository URL from git remote
REPOSITORY_URL=$(git remote get-url origin 2>/dev/null || echo "")
if [ -z "$REPOSITORY_URL" ]; then
  read -p "GitHub repository URL (e.g., https://github.com/org/repo): " REPOSITORY_URL
  [ -z "$REPOSITORY_URL" ] && { echo "ERROR: Repository URL is required."; exit 1; }
fi
# Ensure HTTPS format for CodeBuild
if [[ "$REPOSITORY_URL" == git@* ]]; then
  REPOSITORY_URL=$(echo "$REPOSITORY_URL" | sed 's|git@github.com:|https://github.com/|')
fi
if [[ ! "$REPOSITORY_URL" == *.git ]]; then
  REPOSITORY_URL="${REPOSITORY_URL}.git"
fi

# owner/repo, for display only
GITHUB_REPO=$(echo "$REPOSITORY_URL" | sed -E 's|https://github.com/||;s|\.git$||')

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
NC='\033[0m'

print_status() { echo -e "${BLUE}[INFO]${NC} $1"; }
print_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
print_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

# ─── CodeConnections (GitHub App) source credential ─────────────────────────
# CodeBuild clones the (private) repo using an AWS CodeConnections GitHub App
# connection instead of a stored Personal Access Token. The connection is a
# durable, account-level, self-refreshing credential — created once, reused by
# every future deploy, with no token to store or rotate.
CONNECTION_NAME="acorn-github"
CONNECTION_ARN=""

CONNECTION_STATUS=""
find_connection() {
  CONNECTION_ARN=""
  CONNECTION_STATUS=""
  local arn
  arn=$(aws codeconnections list-connections --region "$AWS_REGION" \
    --query "Connections[?ConnectionName=='$CONNECTION_NAME'].ConnectionArn | [0]" \
    --output text 2>/dev/null || echo "")
  if [ -z "$arn" ] || [ "$arn" = "None" ]; then
    return 0
  fi
  CONNECTION_ARN="$arn"
  CONNECTION_STATUS=$(aws codeconnections get-connection --connection-arn "$arn" --region "$AWS_REGION" \
    --query 'Connection.ConnectionStatus' --output text 2>/dev/null || echo "")
}

ensure_connection() {
  find_connection
  local status="$CONNECTION_STATUS"

  if [ -z "$CONNECTION_ARN" ]; then
    print_status "Creating CodeConnections GitHub App connection: $CONNECTION_NAME"
    CONNECTION_ARN=$(aws codeconnections create-connection \
      --provider-type GitHub \
      --connection-name "$CONNECTION_NAME" \
      --region "$AWS_REGION" \
      --query 'ConnectionArn' --output text 2>/dev/null || echo "")
    [ -z "$CONNECTION_ARN" ] && print_error "Failed to create CodeConnections connection."
    status="PENDING"
  fi

  if [ "$status" != "AVAILABLE" ]; then
    echo ""
    echo "============================================"
    echo "  ONE-TIME STEP: Authorize the GitHub connection"
    echo "============================================"
    echo ""
    echo "A CodeConnections connection has been created but needs a one-time"
    echo "authorization in the AWS console before deployments can pull your repo."
    echo "This connects AWS to GitHub securely — no long-lived token is stored."
    echo ""
    echo "  1. Open the CodeConnections console:"
    echo "     https://console.aws.amazon.com/codesuite/settings/connections?region=$AWS_REGION"
    echo "  2. Select the connection named:  $CONNECTION_NAME"
    echo "  3. Choose 'Update pending connection'."
    echo "  4. In the GitHub popup, install/authorize the 'AWS Connector for GitHub'"
    echo "     app and grant it access to your ACoRN repository."
    echo "  5. The connection status becomes 'Available'."
    echo ""
    echo "Then re-run this script to continue the deployment:"
    echo "     ./deploy.sh"
    echo ""
    echo "============================================"
    exit 0
  fi

  print_success "CodeConnections connection is available"
}

# ─── Pre-flight checks ─────────────────────────────────────────────────────
echo "============================================"
echo "  ACoRN — Deployment"
echo "============================================"
echo ""

command -v aws >/dev/null 2>&1 || print_error "AWS CLI not found. Install: https://aws.amazon.com/cli/"

AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) || \
  print_error "AWS credentials not configured. Run 'aws sso login' or configure credentials."
AWS_REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region 2>/dev/null || echo "us-east-1")}}

print_status "AWS Account: $AWS_ACCOUNT_ID"
print_status "Region: $AWS_REGION"
print_status "Repository: $GITHUB_REPO"
print_status "Branch: $SOURCE_BRANCH"
echo ""

# ─── CDK bootstrap (one time per account and region) ───────────────────────
# The build role is deliberately narrow: it deploys through the CDK bootstrap roles and
# cannot create them. An administrator bootstraps the account once.
BOOTSTRAP_STATUS=$(aws cloudformation describe-stacks --stack-name CDKToolkit --region "$AWS_REGION" \
  --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo "NONE")
if [[ "$BOOTSTRAP_STATUS" != *_COMPLETE ]] || [[ "$BOOTSTRAP_STATUS" == *ROLLBACK* ]]; then
  echo ""
  echo "CDK is not bootstrapped in $AWS_ACCOUNT_ID / $AWS_REGION (CDKToolkit: $BOOTSTRAP_STATUS)."
  echo "An administrator runs this once, for example in AWS CloudShell (Node.js is preinstalled):"
  echo ""
  echo "    npx aws-cdk@2.1147.0 bootstrap aws://$AWS_ACCOUNT_ID/$AWS_REGION"
  echo ""
  echo "Then run ./deploy.sh again."
  exit 1
fi

# ─── Check for existing deployment (redeploy shortcut) ─────────────────────
EXISTING_PROJECT=$(aws codebuild batch-get-projects --names "$CODEBUILD_PROJECT_NAME" \
  --query 'projects[0].name' --output text 2>/dev/null || echo "")

RECONFIGURE=false
for arg in "$@"; do
  if [[ "$arg" == "--reconfigure" ]]; then
    RECONFIGURE=true
  fi
done

if [ "$EXISTING_PROJECT" = "$CODEBUILD_PROJECT_NAME" ] && [ "$RECONFIGURE" = "false" ]; then
  print_status "Existing deployment found. Starting redeploy..."
  echo ""
  echo "  (Use --reconfigure to update the CodeBuild project settings)"
  echo ""

  BUILD_ID=$(aws codebuild start-build \
    --project-name "$CODEBUILD_PROJECT_NAME" \
    --source-version "$SOURCE_BRANCH" \
    --environment-variables-override "[{\"name\":\"DEPLOY_MODE\",\"value\":\"full\",\"type\":\"PLAINTEXT\"}]" \
    --query 'build.id' \
    --output text)

  [ -z "$BUILD_ID" ] && print_error "Failed to start build"
  print_success "Build started: $BUILD_ID"

  SKIP_SETUP=true
else
  SKIP_SETUP=false

  # ─── Step 0: Ensure the CodeConnections connection is authorized ────────────
  ensure_connection

  # ─── Confirm and proceed ────────────────────────────────────────────────────
  echo ""
  echo "─────────────────────────────────────────"
  echo "  Repository:  $GITHUB_REPO"
  echo "  Account:     $AWS_ACCOUNT_ID"
  echo "  Region:      $AWS_REGION"
  echo "─────────────────────────────────────────"
  echo ""
  read -p "Proceed with deployment? (y/N): " CONFIRM
  [[ ! "$CONFIRM" =~ ^[Yy]$ ]] && { echo "Cancelled."; exit 0; }
fi

# ─── Create IAM Service Role for CodeBuild ──────────────────────────────────
if [ "$SKIP_SETUP" = "false" ]; then
ROLE_NAME="acorn-codebuild-role"
print_status "Checking IAM role: $ROLE_NAME"

if aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  print_success "IAM role exists"
  ROLE_ARN=$(aws iam get-role --role-name "$ROLE_NAME" --query 'Role.Arn' --output text)
  NEW_ROLE=false
else
  print_status "Creating IAM role..."
  TRUST_DOC='{
    "Version":"2012-10-17",
    "Statement":[{
      "Effect":"Allow",
      "Principal":{"Service":"codebuild.amazonaws.com"},
      "Action":"sts:AssumeRole"
    }]
  }'

  ROLE_ARN=$(aws iam create-role \
    --role-name "$ROLE_NAME" \
    --assume-role-policy-document "$TRUST_DOC" \
    --query 'Role.Arn' --output text)

  print_success "IAM role created"
  NEW_ROLE=true
fi

# Least privilege: CDK deploys through its bootstrap roles (cdk-*), so the build itself only
# assumes those roles, reads stack outputs, publishes the website (site bucket + CloudFront),
# checks for the Whisper model, pulls the code through the connection and writes its logs.
BUILD_POLICY=$(cat <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {"Sid": "CdkBootstrapRoles", "Effect": "Allow", "Action": "sts:AssumeRole",
     "Resource": "arn:aws:iam::$AWS_ACCOUNT_ID:role/cdk-*"},
    {"Sid": "ReadStacks", "Effect": "Allow", "Action": "cloudformation:DescribeStacks",
     "Resource": ["arn:aws:cloudformation:$AWS_REGION:$AWS_ACCOUNT_ID:stack/Acorn*/*",
                  "arn:aws:cloudformation:$AWS_REGION:$AWS_ACCOUNT_ID:stack/CDKToolkit/*"]},
    {"Sid": "BootstrapVersion", "Effect": "Allow", "Action": "ssm:GetParameter",
     "Resource": "arn:aws:ssm:$AWS_REGION:$AWS_ACCOUNT_ID:parameter/cdk-bootstrap/*"},
    {"Sid": "PublishWebsite", "Effect": "Allow",
     "Action": ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
     "Resource": ["arn:aws:s3:::acornhostingstack-sitebucket*", "arn:aws:s3:::acornhostingstack-sitebucket*/*"]},
    {"Sid": "RefreshCloudFront", "Effect": "Allow", "Action": "cloudfront:CreateInvalidation",
     "Resource": "arn:aws:cloudfront::$AWS_ACCOUNT_ID:distribution/*"},
    {"Sid": "FindWhisperModel", "Effect": "Allow", "Action": "s3:ListBucket",
     "Resource": "arn:aws:s3:::acorncorestack-storagedatabucket*"},
    {"Sid": "PullCode", "Effect": "Allow",
     "Action": ["codeconnections:UseConnection", "codeconnections:GetConnectionToken",
                "codestar-connections:UseConnection", "codestar-connections:GetConnectionToken"],
     "Resource": "$CONNECTION_ARN"},
    {"Sid": "BuildLogs", "Effect": "Allow",
     "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
     "Resource": "arn:aws:logs:$AWS_REGION:$AWS_ACCOUNT_ID:log-group:/aws/codebuild/$CODEBUILD_PROJECT_NAME*"}
  ]
}
EOF
)
aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name acorn-deploy --policy-document "$BUILD_POLICY"
# Older versions of this script attached AdministratorAccess: remove it
aws iam detach-role-policy --role-name "$ROLE_NAME" \
  --policy-arn "arn:aws:iam::aws:policy/AdministratorAccess" 2>/dev/null && \
  print_status "Removed AdministratorAccess from $ROLE_NAME" || true
print_success "IAM role has the least-privilege deploy policy"
if [ "$NEW_ROLE" = "true" ]; then
  print_status "Waiting 10s for IAM propagation..."
  sleep 10
fi

# ─── Create or Update CodeBuild Project ─────────────────────────────────────
print_status "Setting up CodeBuild project: $CODEBUILD_PROJECT_NAME"

ENVIRONMENT=$(cat <<EOF
{
  "type": "ARM_CONTAINER",
  "image": "aws/codebuild/amazonlinux-aarch64-standard:3.0",
  "computeType": "BUILD_GENERAL1_MEDIUM",
  "privilegedMode": true,
  "environmentVariables": [
    {"name": "CDK_DEFAULT_REGION", "value": "$AWS_REGION", "type": "PLAINTEXT"},
    {"name": "CDK_DEFAULT_ACCOUNT", "value": "$AWS_ACCOUNT_ID", "type": "PLAINTEXT"},
    {"name": "AWS_DEFAULT_REGION", "value": "$AWS_REGION", "type": "PLAINTEXT"}
  ]
}
EOF
)

SOURCE="{\"type\":\"GITHUB\",\"location\":\"$REPOSITORY_URL\",\"buildspec\":\"buildspec.yml\",\"auth\":{\"type\":\"CODECONNECTIONS\",\"resource\":\"$CONNECTION_ARN\"}}"
ARTIFACTS='{"type":"NO_ARTIFACTS"}'

if aws codebuild batch-get-projects --names "$CODEBUILD_PROJECT_NAME" --query 'projects[0].name' --output text 2>/dev/null | grep -q "$CODEBUILD_PROJECT_NAME"; then
  print_status "Updating existing CodeBuild project..."
  aws codebuild update-project \
    --name "$CODEBUILD_PROJECT_NAME" \
    --source "$SOURCE" \
    --source-version "$SOURCE_BRANCH" \
    --artifacts "$ARTIFACTS" \
    --environment "$ENVIRONMENT" \
    --service-role "$ROLE_ARN" \
    --output json > /dev/null
else
  print_status "Creating CodeBuild project..."
  aws codebuild create-project \
    --name "$CODEBUILD_PROJECT_NAME" \
    --source "$SOURCE" \
    --source-version "$SOURCE_BRANCH" \
    --artifacts "$ARTIFACTS" \
    --environment "$ENVIRONMENT" \
    --service-role "$ROLE_ARN" \
    --output json > /dev/null || print_error "Failed to create CodeBuild project."
fi
print_success "CodeBuild project ready"

# ─── Start Build ────────────────────────────────────────────────────────────
echo ""
print_status "Starting deployment build..."
BUILD_ID=$(aws codebuild start-build \
  --project-name "$CODEBUILD_PROJECT_NAME" \
  --source-version "$SOURCE_BRANCH" \
  --environment-variables-override "[{\"name\":\"DEPLOY_MODE\",\"value\":\"full\",\"type\":\"PLAINTEXT\"}]" \
  --query 'build.id' \
  --output text)

[ -z "$BUILD_ID" ] && print_error "Failed to start build"
print_success "Build started: $BUILD_ID"

fi  # end SKIP_SETUP

# ─── Stream Logs ────────────────────────────────────────────────────────────
echo ""
print_status "Streaming build logs (Ctrl+C to stop watching — build continues in background)..."
echo ""

LOG_GROUP="/aws/codebuild/$CODEBUILD_PROJECT_NAME"
LOG_STREAM=$(echo "$BUILD_ID" | cut -d':' -f2)

sleep 5  # Wait for logs to start

BUILD_STATUS="IN_PROGRESS"
LAST_TOKEN=""

while [ "$BUILD_STATUS" = "IN_PROGRESS" ]; do
  # Get logs
  if [ -z "$LAST_TOKEN" ]; then
    LOG_OUTPUT=$(aws logs get-log-events \
      --log-group-name "$LOG_GROUP" \
      --log-stream-name "$LOG_STREAM" \
      --start-from-head \
      --output json \
      --region "$AWS_REGION" 2>/dev/null || echo "")
  else
    LOG_OUTPUT=$(aws logs get-log-events \
      --log-group-name "$LOG_GROUP" \
      --log-stream-name "$LOG_STREAM" \
      --next-token "$LAST_TOKEN" \
      --output json \
      --region "$AWS_REGION" 2>/dev/null || echo "")
  fi

  # Print log messages
  if [ -n "$LOG_OUTPUT" ]; then
    echo "$LOG_OUTPUT" | python3 -c "
import sys, json
try:
    data = json.load(sys.stdin)
    for event in data.get('events', []):
        msg = event.get('message', '').rstrip()
        if msg and not msg.startswith('[Container]'):
            print(msg)
except: pass
" 2>/dev/null || true

    LAST_TOKEN=$(echo "$LOG_OUTPUT" | python3 -c "
import sys, json
try:
    data = json.load(sys.stdin)
    print(data.get('nextForwardToken', ''))
except: pass
" 2>/dev/null || echo "")
  fi

  # Check build status
  BUILD_STATUS=$(aws codebuild batch-get-builds --ids "$BUILD_ID" \
    --query 'builds[0].buildStatus' --output text \
    --region "$AWS_REGION" 2>/dev/null || echo "IN_PROGRESS")

  sleep 3
done

# Keep build logs for 90 days, like the app logs
MSYS_NO_PATHCONV=1 aws logs put-retention-policy --log-group-name "$LOG_GROUP" --retention-in-days 90 \n  --region "$AWS_REGION" 2>/dev/null || true

# ─── Final Status ───────────────────────────────────────────────────────────
echo ""
if [ "$BUILD_STATUS" = "SUCCEEDED" ]; then
  print_success "Deployment completed successfully!"
  echo ""

  # Extract key outputs
  SITE_URL=$(aws cloudformation describe-stacks --stack-name "${STACK_PREFIX}HostingStack" --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='SiteUrl'].OutputValue" --output text 2>/dev/null || echo "")
  API_URL=$(aws cloudformation describe-stacks --stack-name "${STACK_PREFIX}ApiStack" --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text 2>/dev/null || echo "")
  USER_POOL_ID=$(aws cloudformation describe-stacks --stack-name "${STACK_PREFIX}CoreStack" --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text 2>/dev/null || echo "")

  echo "============================================"
  echo ""
  [ -n "$SITE_URL" ]    && echo "  Website:      $SITE_URL"
  [ -n "$API_URL" ]     && echo "  API URL:      $API_URL"
  [ -n "$USER_POOL_ID" ] && echo "  User Pool:    $USER_POOL_ID"
  echo ""
  echo "============================================"
  echo ""
  echo "Next steps:"
  echo "  1. Create the first user in the Cognito console (User Pool above); there is no sign-up page"
  [ -n "$SITE_URL" ] && echo "  2. Open the website: $SITE_URL"
  echo "  3. Upload a short audio file to test the ACoRN pipeline"
  echo ""
else
  print_error "Deployment failed with status: $BUILD_STATUS
  Check logs: https://console.aws.amazon.com/codesuite/codebuild/projects/$CODEBUILD_PROJECT_NAME/build/$BUILD_ID/"
fi
