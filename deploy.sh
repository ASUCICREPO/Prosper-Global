#!/bin/bash
# ACoRN — Deployment via CodeBuild
# Creates a CodeBuild project and kicks off the build remotely.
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

# Extract owner/repo for display
GITHUB_REPO=$(echo "$REPOSITORY_URL" | sed -E 's|https://github.com/||;s|\.git$||')

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
NC='\033[0m'

print_status() { echo -e "${BLUE}[INFO]${NC} $1"; }
print_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
print_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

# Read secret input — works on Git Bash/mintty where read -s mangles paste
read_secret() {
  local prompt="$1"
  printf '%s' "$prompt"
  stty -echo 2>/dev/null || true
  IFS= read -r REPLY
  stty echo 2>/dev/null || true
  printf '\n'
  # Strip trailing carriage return (Windows)
  REPLY="${REPLY%$'\r'}"
}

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

# ─── Check for existing deployment (redeploy shortcut) ─────────────────────
EXISTING_PROJECT=$(aws codebuild batch-get-projects --names "$CODEBUILD_PROJECT_NAME" \
  --query 'projects[0].name' --output text 2>/dev/null || echo "")

SECRET_EXISTS=""
if aws secretsmanager describe-secret --secret-id acorn/github-token \
  --region "$AWS_REGION" >/dev/null 2>&1; then
  SECRET_EXISTS="true"
fi

RECONFIGURE=false
for arg in "$@"; do
  if [[ "$arg" == "--reconfigure" ]]; then
    RECONFIGURE=true
  fi
done

if [ "$EXISTING_PROJECT" = "$CODEBUILD_PROJECT_NAME" ] && [ "$SECRET_EXISTS" = "true" ] && [ "$RECONFIGURE" = "false" ]; then
  print_status "Existing deployment found. Starting redeploy..."
  echo ""
  echo "  (Use --reconfigure to update tokens or settings)"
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

  if [ "$EXISTING_PROJECT" = "$CODEBUILD_PROJECT_NAME" ] && [ -z "$SECRET_EXISTS" ]; then
    print_status "CodeBuild project exists but GitHub token is missing. Re-entering setup..."
    echo ""
  fi

  # ─── Step 0: Ensure the CodeConnections connection is authorized ────────────
  ensure_connection

  # ─── Step 1: Collect one-time GitHub PAT (for Amplify app creation only) ────
  # This token is used ONCE, at first deploy, to create the Amplify app's GitHub
  # App connection. It is NOT used by CodeBuild to clone — that goes through the
  # CodeConnections connection above. On redeploys the Amplify app already exists
  # and needs no token, so the PAT is only REQUIRED on first-time setup.
  if [ "$RECONFIGURE" = "true" ] || [ "$SECRET_EXISTS" = "true" ]; then
    GITHUB_TOKEN_REQUIRED=false
  else
    GITHUB_TOKEN_REQUIRED=true
  fi

  if [ "$GITHUB_TOKEN_REQUIRED" = "true" ]; then
    echo "First-time setup needs a GitHub Personal Access Token, used ONCE to create"
    echo "the Amplify app's GitHub connection. It is not stored for reuse by the"
    echo "build pipeline — you can revoke it after this deploy succeeds."
    echo "Generate one at: https://github.com/settings/tokens"
    echo ""
    echo "Required permissions (fine-grained token):"
    echo "  - Contents: Read"
    echo "  - Webhooks: Read and write"
    echo ""
    echo "  NOTE: This should be a token for YOUR fork/clone of ACoRN."
    echo ""
    read_secret "GitHub PAT (one-time, for Amplify app creation): "
    GITHUB_TOKEN="$REPLY"
    [ -z "$GITHUB_TOKEN" ] && print_error "GitHub token is required to create the Amplify app on first deploy."
    echo "  ✓ Token received (${#GITHUB_TOKEN} characters)"
  else
    echo "The Amplify app is already created, so a GitHub PAT is not needed to"
    echo "reconfigure. Press Enter to skip (recommended). Only provide a token if"
    echo "you are intentionally re-establishing the Amplify GitHub connection."
    echo ""
    read_secret "GitHub PAT (optional — press Enter to skip): "
    GITHUB_TOKEN="$REPLY"
    if [ -n "$GITHUB_TOKEN" ]; then
      echo "  ✓ Token received (${#GITHUB_TOKEN} characters)"
    else
      echo "  ↳ Skipped — leaving the existing GitHub token secret unchanged."
    fi
  fi

  # ─── Step 2: Collect admin email (optional) ────────────────────────────────
  echo ""
  echo "The admin email is used for SES notification delivery. It will receive"
  echo "pipeline completion reports and alerts. Leave blank to skip — notifications"
  echo "can be configured later."
  echo ""
  read -p "Admin email address (for pipeline notifications): " ADMIN_EMAIL
  ADMIN_EMAIL=${ADMIN_EMAIL:-}
  if [ -n "$ADMIN_EMAIL" ]; then
    echo "  ✓ Notifications will be sent to: $ADMIN_EMAIL"
  else
    print_status "No admin email provided — skipping notification setup."
  fi

  # ─── Confirm and proceed ────────────────────────────────────────────────────
  echo ""
  echo "─────────────────────────────────────────"
  echo "  Repository:  $GITHUB_REPO"
  echo "  Admin email: ${ADMIN_EMAIL:-<none>}"
  echo "  Account:     $AWS_ACCOUNT_ID"
  echo "  Region:      $AWS_REGION"
  echo "─────────────────────────────────────────"
  echo ""
  read -p "Proceed with deployment? (y/N): " CONFIRM
  [[ ! "$CONFIRM" =~ ^[Yy]$ ]] && { echo "Cancelled."; exit 0; }
fi

# ─── Store secrets in Secrets Manager ───────────────────────────────────────
if [ "$SKIP_SETUP" = "false" ]; then
echo ""
print_status "Storing secrets in Secrets Manager..."

store_secret() {
  local id="$1"
  local value="$2"
  aws secretsmanager create-secret \
    --name "$id" \
    --secret-string "$value" \
    --region "$AWS_REGION" 2>/dev/null || \
  aws secretsmanager put-secret-value \
    --secret-id "$id" \
    --secret-string "$value" \
    --region "$AWS_REGION" 2>/dev/null || \
  { echo "  WARNING: Could not store $id"; return 1; }
  echo "  ✓ $id"
}

# Only store the GitHub token when one was actually entered.
if [ -n "$GITHUB_TOKEN" ]; then
  store_secret "acorn/github-token" "$GITHUB_TOKEN"
fi

# ─── Create IAM Service Role for CodeBuild ──────────────────────────────────
ROLE_NAME="acorn-codebuild-role"
print_status "Checking IAM role: $ROLE_NAME"

if aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  print_success "IAM role exists"
  ROLE_ARN=$(aws iam get-role --role-name "$ROLE_NAME" --query 'Role.Arn' --output text)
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

  # Broad deployment policy — CDK needs to create all infrastructure
  aws iam attach-role-policy \
    --role-name "$ROLE_NAME" \
    --policy-arn "arn:aws:iam::aws:policy/AdministratorAccess"

  print_success "IAM role created (AdministratorAccess — sandbox only)"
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
    {"name": "GITHUB_REPO", "value": "$GITHUB_REPO", "type": "PLAINTEXT"},
    {"name": "ADMIN_EMAIL", "value": "${ADMIN_EMAIL:-}", "type": "PLAINTEXT"},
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

# ─── Final Status ───────────────────────────────────────────────────────────
echo ""
if [ "$BUILD_STATUS" = "SUCCEEDED" ]; then
  print_success "Deployment completed successfully!"
  echo ""

  # Extract key outputs
  AMPLIFY_URL=$(aws cloudformation describe-stacks --stack-name "${STACK_PREFIX}HostingStack" --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='AmplifyAppUrl'].OutputValue" --output text 2>/dev/null || echo "")
  API_URL=$(aws cloudformation describe-stacks --stack-name "${STACK_PREFIX}ApiStack" --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text 2>/dev/null || echo "")
  USER_POOL_ID=$(aws cloudformation describe-stacks --stack-name "${STACK_PREFIX}CoreStack" --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text 2>/dev/null || echo "")

  echo "============================================"
  echo ""
  [ -n "$AMPLIFY_URL" ] && echo "  App URL:      $AMPLIFY_URL"
  [ -n "$API_URL" ]     && echo "  API URL:      $API_URL"
  [ -n "$USER_POOL_ID" ] && echo "  User Pool:    $USER_POOL_ID"
  echo ""
  echo "============================================"
  echo ""
  echo "Next steps:"
  echo "  1. Wait 3-5 minutes for Amplify to build the frontend"
  [ -n "$AMPLIFY_URL" ] && echo "  2. Visit: $AMPLIFY_URL"
  echo "  3. Upload audio files to test the ACoRN pipeline"
  echo ""
else
  print_error "Deployment failed with status: $BUILD_STATUS
  Check logs: https://console.aws.amazon.com/codesuite/codebuild/projects/$CODEBUILD_PROJECT_NAME/build/$BUILD_ID/"
fi
