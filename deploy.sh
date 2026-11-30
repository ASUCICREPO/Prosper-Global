#!/bin/bash
# ACoRN — one-command deployment
#
#   ./deploy.sh                 deploy, or redeploy with the saved settings
#   ./deploy.sh --reconfigure   ask the setup questions again
#
# Needs only the AWS CLI (v2), signed in as an administrator of the target account, and git
# (or Python, if the code was downloaded as a zip). Node.js, CDK and Docker are not needed locally.
#
# What it does:
#   1. Bootstraps CDK in the account and region if needed (one CloudFormation stack, CDKToolkit).
#   2. Packages this code and uploads it to a private S3 bucket.
#   3. Creates or updates a CodeBuild project with a least-privilege role and runs the build:
#      tests, CDK deploy, website publish (S3 + CloudFront), optional Whisper backup.
#   4. Invites the first user by email and prints the website address.

set -euo pipefail

# ─── Configuration ──────────────────────────────────────────────────────────
STACK_PREFIX="Acorn"
CODEBUILD_PROJECT_NAME="acorn-deployment"
ROLE_NAME="acorn-codebuild-role"
CDK_QUALIFIER="hnb659fds"
ROOT="$(cd "$(dirname "$0")" && pwd)"
BOOTSTRAP_TEMPLATE="$ROOT/backend/scripts/cdk-bootstrap-template.yaml"

RECONFIGURE=false
for arg in "$@"; do
  case "$arg" in
    --reconfigure) RECONFIGURE=true ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (use --reconfigure or --help)"; exit 1 ;;
  esac
done

RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[0;33m'
NC='\033[0m'
print_status() { echo -e "${BLUE}[INFO]${NC} $1"; }
print_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
print_warning() { echo -e "${YELLOW}[WARNING]${NC} $1"; }
print_error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

stack_output() { # stack key
  aws cloudformation describe-stacks --stack-name "$1" --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue | [0]" --output text 2>/dev/null || echo ""
}

# ─── Pre-flight ─────────────────────────────────────────────────────────────
echo "============================================"
echo "  ACoRN — Deployment"
echo "============================================"
echo ""

command -v aws >/dev/null 2>&1 || print_error "AWS CLI not found. Install: https://aws.amazon.com/cli/"
export AWS_PAGER=""

AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) || \
  print_error "AWS credentials not configured or expired. Sign in (for example 'aws sso login') and run again."
AWS_REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region 2>/dev/null || echo "us-east-1")}}
AWS_REGION=${AWS_REGION:-us-east-1}
SOURCE_BUCKET="acorn-deploy-source-${AWS_ACCOUNT_ID}-${AWS_REGION}"

print_status "AWS account: $AWS_ACCOUNT_ID"
print_status "Region:      $AWS_REGION"
echo ""

# ─── Settings: first run or --reconfigure asks; later runs reuse them ──────
EXISTING_PROJECT=$(aws codebuild batch-get-projects --names "$CODEBUILD_PROJECT_NAME" --region "$AWS_REGION" \
  --query 'projects[0].name' --output text 2>/dev/null || echo "")
[ "$EXISTING_PROJECT" = "None" ] && EXISTING_PROJECT=""

ENABLE_WHISPER="false"
FIRST_USER_EMAIL=""
if [ -n "$EXISTING_PROJECT" ] && [ "$RECONFIGURE" = "false" ]; then
  ENABLE_WHISPER=$(aws codebuild batch-get-projects --names "$CODEBUILD_PROJECT_NAME" --region "$AWS_REGION" \
    --query "projects[0].environment.environmentVariables[?name=='ENABLE_WHISPER'].value | [0]" --output text 2>/dev/null || echo "false")
  [ "$ENABLE_WHISPER" = "true" ] || ENABLE_WHISPER="false"
  print_status "Existing deployment found: redeploying with the saved settings (Whisper backup: $ENABLE_WHISPER)."
  print_status "Use ./deploy.sh --reconfigure to change them."
else
  echo "First user: ACoRN has no sign-up page. Enter the email address of the first person who"
  echo "should sign in; they receive an invitation with a temporary password. Leave blank to skip."
  read -r -p "First user's email: " FIRST_USER_EMAIL
  FIRST_USER_EMAIL="${FIRST_USER_EMAIL%$'\r'}"
  echo ""
  echo "Whisper backup: a second speech-to-text engine for recordings Amazon Transcribe can't read"
  echo "reliably. It runs on a GPU (ml.g4dn.xlarge, SageMaker asynchronous inference) that scales to zero"
  echo "when idle, and needs that instance quota in the account. Without it, those recordings stop with"
  echo "a clear reason. It can be turned on later with ./deploy.sh --reconfigure."
  read -r -p "Turn on the Whisper backup? (y/N): " WHISPER_ANSWER
  [[ "${WHISPER_ANSWER%$'\r'}" =~ ^[Yy]$ ]] && ENABLE_WHISPER="true"
  echo ""
  echo "─────────────────────────────────────────"
  echo "  Account:        $AWS_ACCOUNT_ID"
  echo "  Region:         $AWS_REGION"
  echo "  First user:     ${FIRST_USER_EMAIL:-<none>}"
  echo "  Whisper backup: $ENABLE_WHISPER"
  echo "─────────────────────────────────────────"
  read -r -p "Deploy ACoRN with these settings? (y/N): " CONFIRM
  [[ "${CONFIRM%$'\r'}" =~ ^[Yy]$ ]] || { echo "Cancelled."; exit 0; }
fi
echo ""

# ─── 1. CDK bootstrap (once per account and region) ────────────────────────
TEMPLATE_VERSION=$(grep -A6 '^  CdkBootstrapVersion:' "$BOOTSTRAP_TEMPLATE" | sed -n 's/.*Value: "\([0-9]*\)".*/\1/p')
CURRENT_VERSION=$(aws ssm get-parameter --name "/cdk-bootstrap/$CDK_QUALIFIER/version" --region "$AWS_REGION" \
  --query Parameter.Value --output text 2>/dev/null || echo "0")
if [ "${CURRENT_VERSION:-0}" -lt "$TEMPLATE_VERSION" ] 2>/dev/null; then
  print_status "Bootstrapping CDK (version $TEMPLATE_VERSION; found ${CURRENT_VERSION:-none})..."
  aws cloudformation deploy --stack-name CDKToolkit --region "$AWS_REGION" \
    --template-file "$BOOTSTRAP_TEMPLATE" --capabilities CAPABILITY_NAMED_IAM \
    --no-fail-on-empty-changeset >/dev/null || print_error "CDK bootstrap failed. Check the CDKToolkit stack in CloudFormation."
  print_success "CDK bootstrapped"
else
  print_success "CDK already bootstrapped (version $CURRENT_VERSION)"
fi

# ─── 2. Package the code and upload it ──────────────────────────────────────
if ! aws s3api head-bucket --bucket "$SOURCE_BUCKET" --region "$AWS_REGION" >/dev/null 2>&1; then
  print_status "Creating the deployment source bucket: $SOURCE_BUCKET"
  if [ "$AWS_REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$SOURCE_BUCKET" --region "$AWS_REGION" >/dev/null
  else
    aws s3api create-bucket --bucket "$SOURCE_BUCKET" --region "$AWS_REGION" \
      --create-bucket-configuration "LocationConstraint=$AWS_REGION" >/dev/null
  fi
  aws s3api put-public-access-block --bucket "$SOURCE_BUCKET" --region "$AWS_REGION" \
    --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  aws s3api put-bucket-policy --bucket "$SOURCE_BUCKET" --region "$AWS_REGION" --policy "{
    \"Version\":\"2012-10-17\",
    \"Statement\":[{\"Sid\":\"HttpsOnly\",\"Effect\":\"Deny\",\"Principal\":\"*\",\"Action\":\"s3:*\",
      \"Resource\":[\"arn:aws:s3:::$SOURCE_BUCKET\",\"arn:aws:s3:::$SOURCE_BUCKET/*\"],
      \"Condition\":{\"Bool\":{\"aws:SecureTransport\":\"false\"}}}]}"
  aws s3api put-bucket-lifecycle-configuration --bucket "$SOURCE_BUCKET" --region "$AWS_REGION" \
    --lifecycle-configuration '{"Rules":[{"ID":"ExpireOldPackages","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":30}}]}'
fi

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT
PACKAGE="$WORK_DIR/source.zip"
if git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if [ -n "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]; then
    print_warning "Uncommitted changes are not deployed: the package is the last commit ($(git -C "$ROOT" rev-parse --short HEAD))."
  fi
  # No line-ending conversion: the scripts run on Linux in CodeBuild
  git -C "$ROOT" -c core.autocrlf=false -c core.eol=lf archive --format=zip -o "$PACKAGE" HEAD
else
  PY=$(command -v python3 || command -v python || true)
  [ -n "$PY" ] || print_error "Packaging needs git or Python."
  "$PY" - "$ROOT" "$PACKAGE" <<'PYTHON'
import os, sys, zipfile
root, out = sys.argv[1], sys.argv[2]
skip = {'node_modules', '.git', '.next', 'out', 'cdk.out', '__pycache__', '.venv'}
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in skip]
        for f in files:
            p = os.path.join(d, f)
            if not f.startswith('.env'):
                z.write(p, os.path.relpath(p, root))
PYTHON
fi
SOURCE_KEY="source/acorn-$(date +%Y%m%d-%H%M%S).zip"
aws s3 cp "$PACKAGE" "s3://$SOURCE_BUCKET/$SOURCE_KEY" --region "$AWS_REGION" --only-show-errors
print_success "Code uploaded: s3://$SOURCE_BUCKET/$SOURCE_KEY"

# ─── 3. CodeBuild role (least privilege) ────────────────────────────────────
if aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  ROLE_ARN=$(aws iam get-role --role-name "$ROLE_NAME" --query 'Role.Arn' --output text)
  NEW_ROLE=false
else
  print_status "Creating IAM role: $ROLE_NAME"
  ROLE_ARN=$(aws iam create-role --role-name "$ROLE_NAME" --query 'Role.Arn' --output text \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"codebuild.amazonaws.com"},"Action":"sts:AssumeRole"}]}')
  NEW_ROLE=true
fi

# CloudFormation deploys through the CDK bootstrap roles (cdk-*), so the build only assumes those
# roles, reads stack outputs, publishes the website, handles the Whisper model, reads its source
# package and writes its own logs.
BUILD_POLICY=$(cat <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {"Sid": "CdkBootstrapRoles", "Effect": "Allow", "Action": "sts:AssumeRole",
     "Resource": "arn:aws:iam::$AWS_ACCOUNT_ID:role/cdk-*"},
    {"Sid": "ReadStacks", "Effect": "Allow", "Action": "cloudformation:DescribeStacks",
     "Resource": ["arn:aws:cloudformation:$AWS_REGION:$AWS_ACCOUNT_ID:stack/Acorn*/*",
                  "arn:aws:cloudformation:$AWS_REGION:$AWS_ACCOUNT_ID:stack/CDKToolkit/*"]},
    {"Sid": "ReadExports", "Effect": "Allow", "Action": "cloudformation:ListExports", "Resource": "*"},
    {"Sid": "BootstrapVersion", "Effect": "Allow", "Action": "ssm:GetParameter",
     "Resource": "arn:aws:ssm:$AWS_REGION:$AWS_ACCOUNT_ID:parameter/cdk-bootstrap/*"},
    {"Sid": "ReadSource", "Effect": "Allow",
     "Action": ["s3:GetObject", "s3:GetObjectVersion", "s3:GetBucketAcl", "s3:GetBucketLocation"],
     "Resource": ["arn:aws:s3:::$SOURCE_BUCKET", "arn:aws:s3:::$SOURCE_BUCKET/*"]},
    {"Sid": "PublishWebsite", "Effect": "Allow",
     "Action": ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
     "Resource": ["arn:aws:s3:::acornhostingstack-sitebucket*", "arn:aws:s3:::acornhostingstack-sitebucket*/*"]},
    {"Sid": "RefreshCloudFront", "Effect": "Allow", "Action": "cloudfront:CreateInvalidation",
     "Resource": "arn:aws:cloudfront::$AWS_ACCOUNT_ID:distribution/*"},
    {"Sid": "WhisperModelList", "Effect": "Allow", "Action": "s3:ListBucket",
     "Resource": "arn:aws:s3:::acorncorestack-storagedatabucket*"},
    {"Sid": "WhisperModelUpload", "Effect": "Allow", "Action": ["s3:PutObject", "s3:AbortMultipartUpload"],
     "Resource": "arn:aws:s3:::acorncorestack-storagedatabucket*/models/*"},
    {"Sid": "BuildLogs", "Effect": "Allow",
     "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
     "Resource": "arn:aws:logs:$AWS_REGION:$AWS_ACCOUNT_ID:log-group:/aws/codebuild/$CODEBUILD_PROJECT_NAME*"}
  ]
}
EOF
)
aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name acorn-deploy --policy-document "$BUILD_POLICY"
# Older versions of this script attached AdministratorAccess
aws iam detach-role-policy --role-name "$ROLE_NAME" \
  --policy-arn "arn:aws:iam::aws:policy/AdministratorAccess" >/dev/null 2>&1 && \
  print_status "Removed AdministratorAccess from $ROLE_NAME" || true
print_success "Build role ready (least privilege)"
if [ "$NEW_ROLE" = "true" ]; then
  print_status "Waiting 10 seconds for the new role to be usable..."
  sleep 10
fi

# ─── 4. CodeBuild project ───────────────────────────────────────────────────
ENVIRONMENT=$(cat <<EOF
{
  "type": "ARM_CONTAINER",
  "image": "aws/codebuild/amazonlinux-aarch64-standard:3.0",
  "computeType": "BUILD_GENERAL1_MEDIUM",
  "privilegedMode": false,
  "environmentVariables": [
    {"name": "CDK_DEFAULT_REGION", "value": "$AWS_REGION", "type": "PLAINTEXT"},
    {"name": "CDK_DEFAULT_ACCOUNT", "value": "$AWS_ACCOUNT_ID", "type": "PLAINTEXT"},
    {"name": "AWS_DEFAULT_REGION", "value": "$AWS_REGION", "type": "PLAINTEXT"},
    {"name": "ENABLE_WHISPER", "value": "$ENABLE_WHISPER", "type": "PLAINTEXT"}
  ]
}
EOF
)
SOURCE="{\"type\":\"S3\",\"location\":\"$SOURCE_BUCKET/$SOURCE_KEY\",\"buildspec\":\"buildspec.yml\"}"
if [ -n "$EXISTING_PROJECT" ]; then
  aws codebuild update-project --name "$CODEBUILD_PROJECT_NAME" --region "$AWS_REGION" \
    --source "$SOURCE" --source-version "" --artifacts '{"type":"NO_ARTIFACTS"}' \
    --environment "$ENVIRONMENT" --service-role "$ROLE_ARN" --timeout-in-minutes 120 >/dev/null
else
  aws codebuild create-project --name "$CODEBUILD_PROJECT_NAME" --region "$AWS_REGION" \
    --source "$SOURCE" --artifacts '{"type":"NO_ARTIFACTS"}' \
    --environment "$ENVIRONMENT" --service-role "$ROLE_ARN" --timeout-in-minutes 120 >/dev/null || \
    print_error "Could not create the CodeBuild project."
fi
print_success "CodeBuild project ready: $CODEBUILD_PROJECT_NAME"

# ─── 5. Build ───────────────────────────────────────────────────────────────
BUILD_ID=$(aws codebuild start-build --project-name "$CODEBUILD_PROJECT_NAME" --region "$AWS_REGION" \
  --query 'build.id' --output text)
[ -n "$BUILD_ID" ] || print_error "Failed to start the build."
print_success "Build started: $BUILD_ID"
echo ""
print_status "Build log (takes about 15-25 minutes; Ctrl+C stops watching, the build continues):"
echo ""

LOG_GROUP="/aws/codebuild/$CODEBUILD_PROJECT_NAME"
LOG_STREAM="${BUILD_ID#*:}"
NEXT_TOKEN=""
BUILD_STATUS="IN_PROGRESS"
FAILED_CHECKS=0
while true; do
  if [ -n "$NEXT_TOKEN" ]; then TOKEN_ARG=(--next-token "$NEXT_TOKEN"); else TOKEN_ARG=(--start-from-head); fi
  if EVENTS=$(aws logs get-log-events --log-group-name "$LOG_GROUP" --log-stream-name "$LOG_STREAM" \
      "${TOKEN_ARG[@]}" --region "$AWS_REGION" --query '[nextForwardToken, events[].message]' \
      --output text 2>/dev/null); then
    NEW_TOKEN=$(printf '%s\n' "$EVENTS" | head -n 1)
    printf '%s\n' "$EVENTS" | tail -n +2 | grep -v '^\[Container\]' | grep -v '^None$' || true
    [ -n "$NEW_TOKEN" ] && NEXT_TOKEN="$NEW_TOKEN"
  fi
  if STATUS=$(aws codebuild batch-get-builds --ids "$BUILD_ID" --region "$AWS_REGION" \
      --query 'builds[0].buildStatus' --output text 2>/dev/null); then
    FAILED_CHECKS=0
    BUILD_STATUS="$STATUS"
    [ "$BUILD_STATUS" != "IN_PROGRESS" ] && break
  else
    FAILED_CHECKS=$((FAILED_CHECKS + 1))
    if [ "$FAILED_CHECKS" -ge 10 ]; then
      print_warning "Lost contact with AWS (credentials expired?). The build continues in CodeBuild:"
      echo "  https://console.aws.amazon.com/codesuite/codebuild/projects/$CODEBUILD_PROJECT_NAME/history?region=$AWS_REGION"
      exit 1
    fi
  fi
  sleep 5
done

MSYS_NO_PATHCONV=1 aws logs put-retention-policy --log-group-name "$LOG_GROUP" --retention-in-days 90 \
  --region "$AWS_REGION" >/dev/null 2>&1 || true

echo ""
[ "$BUILD_STATUS" = "SUCCEEDED" ] || print_error "Deployment failed ($BUILD_STATUS). Log:
  https://console.aws.amazon.com/codesuite/codebuild/projects/$CODEBUILD_PROJECT_NAME/build/$BUILD_ID/?region=$AWS_REGION"

# ─── 6. First user ──────────────────────────────────────────────────────────
SITE_URL=$(stack_output "${STACK_PREFIX}HostingStack" SiteUrl)
USER_POOL_ID=$(stack_output "${STACK_PREFIX}CoreStack" UserPoolId)
if [ -n "$FIRST_USER_EMAIL" ] && [ -n "$USER_POOL_ID" ] && [ "$USER_POOL_ID" != "None" ]; then
  if aws cognito-idp admin-get-user --user-pool-id "$USER_POOL_ID" --username "$FIRST_USER_EMAIL" \
      --region "$AWS_REGION" >/dev/null 2>&1; then
    print_status "User $FIRST_USER_EMAIL already exists."
  elif aws cognito-idp admin-create-user --user-pool-id "$USER_POOL_ID" --username "$FIRST_USER_EMAIL" \
      --user-attributes Name=email,Value="$FIRST_USER_EMAIL" Name=email_verified,Value=true \
      --desired-delivery-mediums EMAIL --region "$AWS_REGION" >/dev/null 2>&1; then
    print_success "Invitation emailed to $FIRST_USER_EMAIL (temporary password, valid 7 days)."
  else
    print_warning "Could not create $FIRST_USER_EMAIL. Add users in the Cognito console (User pool: $USER_POOL_ID)."
  fi
fi

print_success "ACoRN is deployed."
echo ""
echo "============================================"
echo "  Website:    ${SITE_URL:-<see AcornHostingStack outputs>}"
echo "  User pool:  ${USER_POOL_ID:-<see AcornCoreStack outputs>}"
echo "============================================"
echo ""
echo "More users: Cognito console → User pools → $USER_POOL_ID → Create user (an invitation is emailed)."
