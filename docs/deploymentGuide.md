# Deployment Guide

This guide provides step-by-step instructions for deploying ACoRN.

---

## Table of Contents

- [Deployment Guide](#deployment-guide)
  - [Requirements](#requirements)
  - [Pre-Deployment](#pre-deployment)
    - [AWS Account Setup](#aws-account-setup)
    - [CLI Tools Installation](#cli-tools-installation)
    - [Environment Configuration](#environment-configuration)
  - [Deployment](#deployment)
    - [Backend Deployment](#backend-deployment)
    - [Frontend Deployment](#frontend-deployment)
  - [Post-Deployment Verification](#post-deployment-verification)
  - [Troubleshooting](#troubleshooting)

---

## Requirements

Before you deploy, you must have the following:

### Accounts
- [ ] **AWS Account** - [Create an AWS Account](https://aws.amazon.com/)
- [ ] **Amazon Bedrock model access** for Claude Sonnet 4.6 in your deployment region. The backend calls the cross-region inference profile `us.anthropic.claude-sonnet-4-6`, so deploy in a US region (default `us-east-1`). IAM allows the model in `us-east-1`, `us-east-2` and `us-west-2`. Enable access in the Bedrock console before the first recording is processed.
- [ ] **Optional (Whisper backup only):** a SageMaker quota of at least 1 `ml.g4dn.xlarge` instance for endpoint usage (check Service Quotas; the endpoint can scale to 2).
- [ ] **Optional (`deploy.sh` only):** a GitHub repository that holds this code (a fork or clone), and permission to authorize the AWS Connector for GitHub app on it.

### CLI Tools
- [ ] **AWS CLI** (v2.x) - [Install AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
- [ ] **Node.js** (v22) and **npm** - [Install Node.js](https://nodejs.org/). CodeBuild uses Node 22.
- [ ] **AWS CDK** (v2.x) - `backend/package.json` includes the CLI (`npx cdk ...`); `npm install -g aws-cdk` also works.
- [ ] **Bash** for the helper scripts (`deploy.sh`, `destroy.sh`, `backend/scripts/*.sh`). On Windows use Git Bash or WSL.
- [ ] **Python 3** with `pip`, only for `upload-whisper-model.sh` (the Whisper backup), and to run the Python tests (`pip install -r backend/requirements-dev.txt`).

### Access Permissions
- [ ] AWS IAM user/role able to create and update:
  - CloudFormation and the CDK bootstrap resources
  - IAM roles and policies
  - S3, DynamoDB, KMS, Cognito
  - Lambda, API Gateway, Step Functions, CloudWatch Logs
  - CloudFront
  - SageMaker and Application Auto Scaling (Whisper stack)
  - Amplify, CodeBuild, CodeConnections, Secrets Manager (only for the options that use them)
- [ ] `deploy.sh` gives its CodeBuild role `AdministratorAccess` and labels it "sandbox only". Replace it with a narrower role before using the script in production.

### Software Dependencies
- [ ] Git - [Install Git](https://git-scm.com/downloads)

---

## Pre-Deployment

### AWS Account Setup

1. **Configure AWS CLI**
   ```bash
   aws configure
   ```
   Enter your:
   - AWS Access Key ID
   - AWS Secret Access Key
   - Default region: `us-east-1` (a US region is required by the Claude inference profile)
   - Default output format: `json`

   Check which account you are using:
   ```bash
   aws sts get-caller-identity
   ```

2. **Bootstrap CDK** (first-time CDK users only)
   ```bash
   cdk bootstrap aws://<your-account-id>/<region>
   ```
   Replace `<your-account-id>` with your 12-digit AWS account ID and `<region>` with your deployment region. `deploy.sh` does this for you when it is needed.

3. **Request Bedrock access** to Claude Sonnet 4.6 in the console, as described under Requirements.

### CLI Tools Installation

1. **Install Node.js dependencies for the backend**
   ```bash
   cd backend
   npm install
   ```

2. **Install Node.js dependencies for the frontend** (not needed for `deploy-frontend.sh`, which installs them itself)
   ```bash
   cd frontend
   npm install
   ```

3. **Install AWS CDK globally** (optional; `npx cdk` works from `backend/`)
   ```bash
   npm install -g aws-cdk
   ```

### Environment Configuration

There is no `.env` file for the backend. Configuration comes from CDK context (`-c name=value` on the command line) and from stack outputs.

1. **CDK context** (optional)

   | Context key | Used for | Example |
   |-------------|----------|---------|
   | `siteUrl` | CloudFront site URL, added to the CORS allow-list (comma-separated list allowed). Set after the first site deploy. | `https://<distribution-id>.cloudfront.net` |
   | `amplifyAppUrl` | Amplify URLs to add to CORS (comma-separated) | `https://main.<app-id>.amplifyapp.com` |
   | `githubRepo` | `owner/repo`; when set, the hosting stack also creates an Amplify app | `<your-org>/<your-repo>` |
   | `githubToken` | GitHub token used once to create the Amplify app's GitHub connection | `<token>` |
   | `amplifyBranch` | Branch Amplify builds (default `main`) | `main` |

   `http://localhost:3000` is always allowed. `deploy.sh` (through CodeBuild) reads the CloudFront site URL from `AcornHostingStack` and passes `siteUrl` automatically.

2. **Variables set automatically on the Lambda functions** (listed for reference; you do not set them)

   | Variable | Description |
   |----------|-------------|
   | `BUCKET_NAME` | Data bucket |
   | `ASSESSMENTS_TABLE`, `PROGRAMS_TABLE`, `TOKEN_MAP_TABLE` | DynamoDB tables |
   | `KMS_KEY_ARN` | Key encrypting the token-map table |
   | `ALLOWED_ORIGINS` | Comma-separated CORS allow-list |
   | `STATE_MACHINE_ARN` | Pipeline state machine (upload-validator only) |
   | `CLAUDE_MODEL_ID` | Bedrock model (translator, redactor, extractor, report-generator) |
   | `WHISPER_ENDPOINT`, `WHISPER_PREFIX` | Whisper endpoint name (`acorn-whisper`) and S3 prefix (`work/whisper`), for transcribe-handler |

3. **Frontend variables.** `backend/scripts/deploy-frontend.sh` writes `frontend/.env.production.local` from the stack outputs. For local development copy `frontend/.env.local.example` to `frontend/.env.local` and fill in the values:

   | Variable | Description | Stack output |
   |----------|-------------|--------------|
   | `NEXT_PUBLIC_API_URL` | API Gateway base URL | `AcornApiStack` `ApiUrl` |
   | `NEXT_PUBLIC_AWS_REGION` | Deployment region | |
   | `NEXT_PUBLIC_USER_POOL_ID` | Cognito user pool | `AcornCoreStack` `UserPoolId` |
   | `NEXT_PUBLIC_USER_POOL_CLIENT_ID` | Cognito app client | `AcornCoreStack` `UserPoolClientId` |
   | `NEXT_PUBLIC_IDENTITY_POOL_ID` | Cognito identity pool | `AcornCoreStack` `IdentityPoolId` |

   > **Important**: these files are git-ignored. Never commit real account, pool or API identifiers.

---

## Deployment

There are two ways to deploy. Both end with the same stacks.

| Stack | Contents | Depends on |
|-------|----------|-----------|
| `AcornCoreStack` | S3 buckets, DynamoDB tables, KMS key, Cognito | |
| `AcornHostingStack` | S3 + CloudFront site (and an Amplify app if `githubRepo` is set) | Core |
| `AcornApiStack` | Lambdas, Step Functions, API Gateway | Core, Hosting |
| `AcornWhisperStack` | Optional SageMaker Whisper endpoint | Core |

### Backend Deployment

#### Option A: Manual CDK deploy (recommended; S3 + CloudFront site)

1. **Navigate to the backend directory**
   ```bash
   cd backend
   ```

2. **Run the tests** (optional)
   ```bash
   npm run build
   npx jest
   python -m pytest
   ```
   `npx jest` runs the 18 CDK tests; `python -m pytest` runs the 169 Python tests.

3. **Synthesize the CloudFormation template** (optional, for review)
   ```bash
   npx cdk synth
   ```

4. **Deploy the three stacks**
   ```bash
   npx cdk deploy AcornCoreStack AcornHostingStack AcornApiStack
   ```
   Review the IAM changes and type `y` when prompted. Deploying `AcornApiStack` alone also deploys the stacks it depends on.

5. **Note the outputs**

   | Stack | Output | Used for |
   |-------|--------|----------|
   | `AcornApiStack` | `ApiUrl` | `NEXT_PUBLIC_API_URL` |
   | `AcornApiStack` | `StateMachineArn` | Inspecting executions |
   | `AcornCoreStack` | `UserPoolId`, `UserPoolClientId`, `IdentityPoolId` | Sign-in; creating users |
   | `AcornCoreStack` | `DataBucketName` | Whisper model upload; data |
   | `AcornHostingStack` | `SiteUrl`, `SiteBucketName`, `SiteDistributionId` | The website |

   > **Important**: `deploy-frontend.sh` reads these outputs itself.

#### Option B: `deploy.sh` (remote build in CodeBuild)

`./deploy.sh` needs only the AWS CLI locally. It:

1. Creates an AWS CodeConnections connection named `acorn-github`. The first run stops and asks you to authorize the connection once in the AWS console, then you run it again.
2. Asks for a GitHub token (first run only; stored in Secrets Manager as `acorn/github-token` and used once to create the Amplify app).
3. Creates the `acorn-codebuild-role` IAM role (`AdministratorAccess`) and the `acorn-deployment` CodeBuild project, using the repository's `origin` remote and your current branch (override with `--branch=<name>`).
4. Starts a build that follows `buildspec.yml`: build and test the backend, bootstrap CDK if needed, then `cdk deploy --all`, and streams the log.

Later runs of `./deploy.sh` redeploy; use `./deploy.sh --reconfigure` to change the token or settings.

Things to know about this option:
- Because `deploy.sh` sets `githubRepo`, it also creates the Amplify app. Amplify, not CloudFront, is the host it prints (`App URL`). The CloudFront site is still created; fill it with `deploy-frontend.sh` if you prefer it.
- `cdk deploy --all` includes `AcornWhisperStack`. Either set up the Whisper backup first (next section) or deploy the three main stacks with Option A.
- The build passes `amplifyAppUrl` but not `siteUrl`. If you use the CloudFront site, add `siteUrl` as described in the next section whenever Core or Api are redeployed some other way.

#### Optional: the Whisper backup engine

The pipeline works without it: a recording that Amazon Transcribe cannot read reliably simply stops with a reason. To enable the backup:

1. Deploy `AcornCoreStack` first (Option A, step 4), because the model goes into its data bucket.
2. Copy the model into the bucket once. The script downloads about 3 GB (`Systran/faster-whisper-large-v3`, pinned revision) and needs Python and AWS credentials:
   ```bash
   bash backend/scripts/upload-whisper-model.sh
   ```
   It writes to `s3://<data-bucket>/models/whisper-large-v3/`. The endpoint has no internet access, so the model must be there before the stack is created.
3. Deploy the stack:
   ```bash
   cd backend
   npx cdk deploy AcornWhisperStack
   ```
   The endpoint (`acorn-whisper`) uses an `ml.g4dn.xlarge` GPU instance and needs the quota above. It starts with one instance, then scales to zero when idle and starts again on demand. The first recording after an idle period waits about 10 minutes.

### Frontend Deployment

1. **Build and publish the site** (needs the three stacks deployed, AWS credentials, and Node.js):
   ```bash
   bash backend/scripts/deploy-frontend.sh
   ```
   The script reads the stack outputs, writes `frontend/.env.production.local`, runs `npx next build` (a static export to `frontend/out`), syncs the files to the site bucket (hashed assets cached for a year, HTML revalidated), and invalidates the CloudFront cache. It prints the site URL. It uses `AWS_REGION`, then `AWS_DEFAULT_REGION`, then `us-east-1`.

2. **Allow the site in CORS (first deploy only).** The site URL must be in the allow-list that the API and the S3 bucket use:
   ```bash
   cd backend
   npx cdk deploy AcornCoreStack AcornApiStack --exclusively -c siteUrl=<your-site-url>
   ```
   Pass the same `-c siteUrl=<your-site-url>` on every later deploy of these two stacks, or the allow-list goes back to `localhost` only.

3. **Create the first user.** There is no sign-up page. In the Cognito console, open the user pool (`UserPoolId` output) and create a user with the person's email address. Cognito emails a temporary password that is valid for 7 days; the user chooses a new password on first sign-in.

4. **Amplify alternative.** With the `githubRepo` context the Amplify app builds `frontend/` from GitHub (static export, `frontend/out`) and `AcornApiStack` supplies its `NEXT_PUBLIC_*` variables and starts the build. This is how `deploy.sh` hosts the site.

---

## Post-Deployment Verification

### Verify Backend Deployment

1. **Check CloudFormation stack status**
   ```bash
   aws cloudformation describe-stacks --stack-name AcornApiStack --region <region> --query "Stacks[0].StackStatus" --output text
   ```
   Expected status: `CREATE_COMPLETE` or `UPDATE_COMPLETE`. Repeat for `AcornCoreStack` and `AcornHostingStack`.

2. **Read the stack outputs**
   ```bash
   aws cloudformation describe-stacks --stack-name AcornApiStack --region <region> --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text
   ```
   Every API route needs a Cognito token, so a plain request without one is rejected. That is the expected result.

### Verify Frontend Deployment

1. **Access the application**

   Navigate to the `SiteUrl` of `AcornHostingStack` (CloudFront) or the Amplify `App URL`.

2. **Test basic functionality**
   - [ ] The sign-in page appears and a user you created can sign in and set a new password
   - [ ] The Programs page loads (empty on a new deployment)
   - [ ] Uploading a short audio file starts processing, and its status moves through Transcribe, Translate, Anonymize and Report
   - [ ] The anonymized transcript opens, and a summary report version appears when the upload has finished
   - [ ] If you deployed Whisper: the endpoint `acorn-whisper` is `InService` in the SageMaker console

---

## Troubleshooting

### Common Issues

#### Issue: Access denied or model errors from Bedrock
**Symptoms**: Translation (fallback), redaction, extraction or reports fail; recordings show `failed`; the Lambda logs show an access error from Bedrock.

**Solution**:
- Enable access to Claude Sonnet 4.6 in the Bedrock console for your account and region.
- Deploy in a US region, or change the model in `backend/lib/api-stack.ts` (see the [Modification Guide](./modificationGuide.md)).

#### Issue: `AcornWhisperStack` fails to deploy or the endpoint never starts
**Symptoms**: The stack fails creating the endpoint, or stays in progress.

**Solution**:
- Check that `bash backend/scripts/upload-whisper-model.sh` completed and `models/whisper-large-v3/` exists in the data bucket.
- Check the SageMaker quota for `ml.g4dn.xlarge` endpoint instances.
- You can skip this stack; the rest of the system works without it.

#### Issue: The site loads but every request shows a CORS or network error
**Symptoms**: The browser console shows CORS errors; sign-in works.

**Solution**:
Redeploy Core and Api with the site URL in the allow-list, and keep passing it:
```bash
cd backend
npx cdk deploy AcornCoreStack AcornApiStack --exclusively -c siteUrl=<your-site-url>
```

#### Issue: A recording stays "Uploaded" and processing never starts
**Symptoms**: The recording page offers "Start processing".

**Solution**:
Press the button. The start request is idempotent, so pressing it twice is safe.

#### Issue: A report stays "Writing" for a long time
**Symptoms**: A version has status `generating`.

**Solution**:
After 20 minutes the site shows it as failed. Open it and choose "Try again"; the retry rebuilds the same version.

#### Issue: Amplify build fails
**Symptoms**: Amplify reports an error such as "Unable to assume specified IAM Role".

**Solution**:
Use the S3 + CloudFront site (`bash backend/scripts/deploy-frontend.sh`). It serves the same static files. Amplify is optional.

#### Issue: CDK Bootstrap Error
**Symptoms**: Error message about CDK not being bootstrapped

**Solution**:
```bash
cdk bootstrap aws://<your-account-id>/<region>
```

#### Issue: Permission Denied
**Symptoms**: Access denied errors during deployment

**Solution**:
- Verify your AWS credentials are configured correctly
- Ensure your IAM user/role has the required permissions
- Check if you're deploying to the correct region

---

## Cleanup

To remove the deployed stacks:

```bash
./destroy.sh
```

`destroy.sh` deletes `AcornWhisperStack` (if deployed), `AcornApiStack`, `AcornHostingStack` and `AcornCoreStack`, then the CodeBuild project, the `acorn-codebuild-role` role and the `acorn/github-token` secret. By default (safe mode) the data-bearing resources are retained: the data bucket, the DynamoDB tables, the KMS key and the Cognito user pool. `./destroy.sh --full` also deletes buckets and tables whose names start with `acorn`, Cognito user pools with `acorn` in the name, matching log groups and Amplify apps, after you type `delete everything`.

> **Warning**: `--full` permanently deletes interview data, reports and user accounts. Back up anything you need first. Check the account and region it prints.

---

## Next Steps

After successful deployment:
1. Review the [User Guide](./userGuide.md) to learn how to use the application
2. Check the [API Documentation](./APIDoc.md) for integration details
3. See the [Modification Guide](./modificationGuide.md) for customization options
