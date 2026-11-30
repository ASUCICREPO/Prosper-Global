#!/usr/bin/env bash
# Build the frontend as static files and publish them to the S3 + CloudFront site.
#
# Usage (from the repo root or backend/):  bash backend/scripts/deploy-frontend.sh
# Needs: AWS credentials for the account, Node.js, and the three stacks deployed.
#
# Reads the API URL and Cognito IDs from the stack outputs, so no .env file is
# needed. Writes frontend/.env.production.local (gitignored) for the build.
set -euo pipefail

REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
FRONTEND="$ROOT/frontend"

output() { # stack key
  aws cloudformation describe-stacks --stack-name "$1" --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue | [0]" --output text
}

API_URL=$(output AcornApiStack ApiUrl)
USER_POOL_ID=$(output AcornCoreStack UserPoolId)
USER_POOL_CLIENT_ID=$(output AcornCoreStack UserPoolClientId)
IDENTITY_POOL_ID=$(output AcornCoreStack IdentityPoolId)
BUCKET=$(output AcornHostingStack SiteBucketName)
DISTRIBUTION_ID=$(output AcornHostingStack SiteDistributionId)
SITE_URL=$(output AcornHostingStack SiteUrl)

for v in API_URL USER_POOL_ID USER_POOL_CLIENT_ID IDENTITY_POOL_ID BUCKET DISTRIBUTION_ID; do
  if [ -z "${!v}" ] || [ "${!v}" = "None" ]; then
    echo "ERROR: $v not found in stack outputs — deploy the stacks first." >&2
    exit 1
  fi
done

echo "Building frontend for $SITE_URL"
cat > "$FRONTEND/.env.production.local" <<EOF
NEXT_PUBLIC_API_URL=$API_URL
NEXT_PUBLIC_AWS_REGION=$REGION
NEXT_PUBLIC_USER_POOL_ID=$USER_POOL_ID
NEXT_PUBLIC_USER_POOL_CLIENT_ID=$USER_POOL_CLIENT_ID
NEXT_PUBLIC_IDENTITY_POOL_ID=$IDENTITY_POOL_ID
EOF

# npm install (not npm ci): ci deletes node_modules first and fails if a dev server holds a file open
(cd "$FRONTEND" && npm install --no-audit --no-fund --loglevel=error && npx next build)

echo "Uploading to s3://$BUCKET"
# Hashed assets: cache for a year. HTML and route data: always revalidate.
aws s3 sync "$FRONTEND/out/_next" "s3://$BUCKET/_next" --region "$REGION" --delete \
  --cache-control "public,max-age=31536000,immutable"
aws s3 sync "$FRONTEND/out" "s3://$BUCKET" --region "$REGION" --delete --exclude "_next/*" \
  --cache-control "no-cache"

aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths "/*" \
  --query "Invalidation.Id" --output text >/dev/null

echo "Done: $SITE_URL"
echo "The API accepts requests from this site only if AcornCoreStack and AcornApiStack were deployed"
echo "with -c siteUrl=$SITE_URL (deploy.sh does this automatically)."
