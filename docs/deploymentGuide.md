# Deployment Guide

This guide explains how to deploy ACoRN into an AWS account with one command, `./deploy.sh`.

> **Before you begin:** See [aws-prerequisites.md](./aws-prerequisites.md) for AWS account setup, IAM, CLI, and service-enablement prerequisites. Complete that document's checklist before starting the deployment steps below.

---

## Table of Contents

- [Deployment Guide](#deployment-guide)
  - [Requirements](#requirements)
  - [Pre-Deployment](#pre-deployment)
  - [Deployment](#deployment)
    - [What deploy.sh Does](#what-deploysh-does)
    - [Redeploying and Changing Settings](#redeploying-and-changing-settings)
  - [Post-Deployment Verification](#post-deployment-verification)
  - [Adding Users](#adding-users)
  - [Teardown](#teardown)
  - [Troubleshooting](#troubleshooting)
  - [Developer Reference: Deploying Without deploy.sh](#developer-reference-deploying-without-deploysh)

---

## Requirements

See [aws-prerequisites.md](./aws-prerequisites.md) for the full list of account, IAM, AWS CLI, and service-enablement requirements (Bedrock model access, SageMaker quota for the Whisper backup, local tooling, etc.) needed before deploying.

---

## Pre-Deployment

All pre-deployment decisions (region, Bedrock access, Whisper, first user's email) are covered in [aws-prerequisites.md](./aws-prerequisites.md), including its Section 9 final checklist. Complete that checklist before starting the deployment steps below.

---

## Deployment

Deployment is done entirely from AWS CloudShell; nothing needs to be installed on your machine.

1. Sign in to the [AWS Console](https://console.aws.amazon.com/) and switch to the region you chose (top-right).
2. Click the **CloudShell** icon (terminal icon in the top navigation bar) and wait for the shell to start.
3. Get the code and run the deploy script:
   ```bash
   git clone https://github.com/ASUCICREPO/Prosper-Global.git
   cd Prosper-Global
   chmod +x deploy.sh
   ./deploy.sh
   ```
   To deploy to a specific region: `AWS_REGION=us-east-1 ./deploy.sh`.
4. Answer the prompts:
   - **First user's email**: receives an invitation with a temporary password (press Enter to skip).
   - **Turn on the Whisper backup? (y/N)**: `N` unless you have the GPU quota.
   - **Deploy ACoRN with these settings? (y/N)**: `y`.
5. Wait for the build to finish (about 15-25 minutes on a first deploy; longer with Whisper, which copies a 3 GB model). The build log is shown as it runs.
6. Note the **Website** address printed at the end, and check the first user's inbox for the invitation.

> **Note**: `deploy.sh` deploys the **last commit** of your checkout. If you have uncommitted changes it says so; commit them first if you want them deployed.

### What deploy.sh Does

1. **Bootstraps CDK** in the account and region if needed: it creates the `CDKToolkit` CloudFormation stack from `backend/scripts/cdk-bootstrap-template.yaml` (the standard CDK bootstrap template, version 32).
2. **Packages the code** (`git archive` of the last commit) and uploads it to a private, HTTPS-only bucket `acorn-deploy-source-<account>-<region>`. Packages expire after 30 days.
3. **Creates or updates the `acorn-codebuild-role`** with a least-privilege policy. The role can only assume the CDK bootstrap roles (`cdk-*`), read stack outputs, publish the website, copy the Whisper model, read its own source package and write its own logs; CloudFormation does the deployment through the bootstrap roles.
4. **Creates or updates the `acorn-deployment` CodeBuild project** and starts a build that follows `buildspec.yml`:
   - installs dependencies and runs the backend tests (CDK and Python)
   - deploys `AcornCoreStack`, `AcornHostingStack` and `AcornApiStack`, passing the website's CloudFront address so the API accepts requests from it (on a first deploy, Core and Hosting go first to create that address)
   - builds the website and publishes it to S3 + CloudFront (`backend/scripts/deploy-frontend.sh`)
   - if the Whisper backup is on: copies the model into the data bucket (once) and deploys `AcornWhisperStack`. If this fails (usually the GPU quota), the build warns and the rest of ACoRN still works.
5. **Invites the first user** (Cognito emails a temporary password, valid 7 days) and prints the website address.

| Stack | Contents | Depends on |
|-------|----------|-----------|
| `AcornCoreStack` | S3 buckets, DynamoDB tables, KMS key, Cognito | |
| `AcornHostingStack` | S3 + CloudFront website | Core |
| `AcornApiStack` | Lambdas, Step Functions, API Gateway | Core, Hosting |
| `AcornWhisperStack` | Optional SageMaker Whisper endpoint | Core |

### Redeploying and Changing Settings

- **Redeploy** (after pulling new code): run `./deploy.sh` again. It reuses the saved settings and asks no questions.
- **Change settings** (for example turn on Whisper, or invite a different first user): `./deploy.sh --reconfigure`.
- Each run uploads a fresh package and runs a new build; nothing is deleted.

---

## Post-Deployment Verification

### Verify the Deployment

1. The script ends with `ACoRN is deployed.` and prints the **Website** address. If it ends with an error, it prints a link to the CodeBuild log.
2. Optionally, in the CloudFormation console, `AcornCoreStack`, `AcornHostingStack` and `AcornApiStack` show `CREATE_COMPLETE` (or `UPDATE_COMPLETE` on a redeploy).

### Test the Application

- [ ] Open the website address. The sign-in page appears.
- [ ] The first user signs in with the emailed temporary password and chooses a new one.
- [ ] The Programs page loads (empty on a new deployment).
- [ ] Uploading a short audio file starts processing, and its status moves through Transcribe, Translate, Anonymize and Report.
- [ ] The anonymized transcript opens, and a summary report version appears when the upload has finished.
- [ ] If Whisper is on: the endpoint `acorn-whisper` is listed in the SageMaker console (it scales to zero instances when idle).

---

## Adding Users

There is no sign-up page. To add a person:

1. Open the **Cognito** console → **User pools** → the pool printed by `deploy.sh` (also the `UserPoolId` output of `AcornCoreStack`).
2. **Create user** → enter their email address.
3. Under **Mark email as verified**, leave it checked so they can sign in right away.
4. Under **Name**, enter their full name (e.g. `Jenny Nguyen`) — ACoRN shows this name (not the email) as the uploader/report author throughout the app, so set it now rather than leaving it blank.
5. Leave the temporary password option as **Send an email invitation**, then **Create user**.
6. They receive a temporary password valid for 7 days and choose a new password on first sign-in.

### Editing a user's name after creation

If a user was created without a name, or it needs to change:

1. **Cognito** console → **User pools** → the pool → **Users** tab → select the user.
2. **User attributes** section → **Edit**.
3. Set the **Name** field to the correct value → **Save changes**.
4. The new name takes effect the next time they sign in (it's read from their ID token on each sign-in, not cached from account creation).

---

## Teardown

`destroy.sh` runs locally (or in CloudShell) and deletes the CloudFormation stacks directly. It has two modes.

### Safe mode (default): remove stacks, keep data

```bash
./destroy.sh
```

Type `destroy` to confirm. It deletes `AcornWhisperStack` (if deployed), `AcornApiStack`, `AcornHostingStack` and `AcornCoreStack`, the `acorn-deployment` CodeBuild project, the deployment source bucket and the `acorn-codebuild-role` role. **Data-bearing resources are retained**: the data bucket, the DynamoDB tables, the KMS key and the Cognito user pool.

> **Note:** CDK gives these retained resources unique auto-generated names, so a fresh deployment does **not** conflict with them — it creates brand-new, empty resources. The real cost of leaving them is that the old data bucket, tables and user pool are silently orphaned: they keep costing money, and every user would need to be re-invited into the new pool. Use full cleanup, or delete them manually, before or after redeploying, to avoid paying for abandoned data.

### Full cleanup: remove everything, including data

```bash
./destroy.sh --full
```

Type `delete everything` to confirm. It reads this deployment's exact S3 bucket names, DynamoDB table names, KMS key id and Cognito user pool id from `AcornCoreStack`'s resources before deleting it, then deletes exactly those — never an account-wide scan by name — plus matching CloudWatch log groups. The KMS key is scheduled for deletion after a 7-day waiting period (the AWS minimum); everything else is deleted immediately.

> **Warning**: `--full` permanently deletes interview data, reports and user accounts. Back up anything you need first, and check the account and region it prints. The `CDKToolkit` bootstrap stack is left in place because other CDK applications in the account may use it.

---

## Troubleshooting

### Issue: The build log stops with "Lost contact with AWS"
**Symptoms**: Your credentials expired, or CloudShell disconnected, while the build was running.

**Solution**: The build continues in CodeBuild. Open the CodeBuild console → `acorn-deployment` → **Build history** to see its result, or rerun `./deploy.sh` (a new build simply redeploys the same code).

### Issue: CloudShell times out during the deploy
**Symptoms**: CloudShell disconnects after about 20 minutes without keyboard input.

**Solution**: Same as above: the build continues in CodeBuild. Reopen CloudShell and check the build history.

### Issue: The build fails in the tests
**Symptoms**: The log shows failing `jest` or `unittest` output before any stack is deployed.

**Solution**: Nothing was changed in the account. Fix the code (or check out a known-good commit) and rerun `./deploy.sh`.

### Issue: Recordings fail with an access error from Bedrock
**Symptoms**: Translation (fallback), anonymization, needs extraction or reports fail; the recording shows `failed`.

**Solution**: Enable access to Claude Sonnet 4.6 in the Bedrock console for your account and region, and deploy in a US region. To use another model, see the [Modification Guide](./modificationGuide.md).

### Issue: "WARNING: AcornWhisperStack did not deploy"
**Symptoms**: The build succeeds but warns about Whisper.

**Solution**: Usually the SageMaker quota for `ml.g4dn.xlarge for endpoint usage` is 0. Request an increase in Service Quotas, then run `./deploy.sh` again. ACoRN works without Whisper: a recording Amazon Transcribe can't read reliably stops with a reason.

### Issue: The website loads but requests fail with CORS or network errors
**Solution**: Run `./deploy.sh` again. The build always reads the website address from `AcornHostingStack` and adds it to the API's allowed origins.

### Issue: The first user did not receive an invitation
**Solution**: Check spam. Cognito's default email sender is limited to a small number of emails per day; for many users, configure Amazon SES for the user pool. You can always add or re-invite users in the Cognito console (see [Adding Users](#adding-users)).

### Issue: A recording stays "Uploaded" and processing never starts
**Solution**: Press "Start processing" on the recording page. The request is idempotent, so pressing it twice is safe.

### Issue: A report stays "Writing" for a long time
**Solution**: After 20 minutes the site shows it as failed. Open it and choose "Try again"; the retry rebuilds the same version.

---

## Developer Reference: Deploying Without deploy.sh

Not needed for a normal deployment. These are the steps the build performs, for developers who want to deploy from their own machine (needs Node.js 22, Python 3, AWS CLI and Bash).

1. **Install and test**
   ```bash
   cd backend
   npm ci
   npm run build
   npx jest
   pip install -r requirements-dev.txt && python -m pytest
   ```
2. **Bootstrap CDK** (once per account and region): `npx cdk bootstrap aws://<account-id>/<region>`
3. **Deploy the stacks.** On a first deploy run `npx cdk deploy AcornCoreStack AcornHostingStack` first to get the `SiteUrl` output, then:
   ```bash
   npx cdk deploy AcornCoreStack AcornHostingStack AcornApiStack -c siteUrl=<SiteUrl>
   ```
   Always pass `-c siteUrl=<SiteUrl>`, or the API stops accepting requests from the website.
4. **Publish the website**: `bash backend/scripts/deploy-frontend.sh`
5. **Optional Whisper backup**: `bash backend/scripts/upload-whisper-model.sh`, then `npx cdk deploy AcornWhisperStack --exclusively`.

### Configuration reference

There is no `.env` file for the backend. Configuration comes from CDK context and stack outputs.

| Context key | Used for |
|-------------|----------|
| `siteUrl` | The website's CloudFront address, added to the CORS allow-list (comma-separated list allowed). `http://localhost:3000` is always allowed. |

Variables set automatically on the Lambda functions (for reference):

| Variable | Description |
|----------|-------------|
| `BUCKET_NAME` | Data bucket |
| `ASSESSMENTS_TABLE`, `PROGRAMS_TABLE`, `TOKEN_MAP_TABLE` | DynamoDB tables |
| `KMS_KEY_ARN` | Key encrypting the token-map table |
| `ALLOWED_ORIGINS` | Comma-separated CORS allow-list |
| `STATE_MACHINE_ARN` | Pipeline state machine (upload-validator only) |
| `CLAUDE_MODEL_ID` | Bedrock model (translator, redactor, extractor, report-generator) |
| `WHISPER_ENDPOINT`, `WHISPER_PREFIX` | Whisper endpoint name (`acorn-whisper`) and S3 prefix (`work/whisper`), for transcribe-handler |

Frontend variables: `deploy-frontend.sh` writes `frontend/.env.production.local` from the stack outputs. For local development copy `frontend/.env.local.example` to `frontend/.env.local` and fill in:

| Variable | Stack output |
|----------|--------------|
| `NEXT_PUBLIC_API_URL` | `AcornApiStack` `ApiUrl` |
| `NEXT_PUBLIC_AWS_REGION` | (deployment region) |
| `NEXT_PUBLIC_USER_POOL_ID` | `AcornCoreStack` `UserPoolId` |
| `NEXT_PUBLIC_USER_POOL_CLIENT_ID` | `AcornCoreStack` `UserPoolClientId` |

> **Important**: these files are git-ignored. Never commit real account, pool or API identifiers.

---

## Next Steps

After a successful deployment:
1. Review the [User Guide](./userGuide.md) to learn how to use the application
2. Check the [API Documentation](./APIDoc.md) for integration details
3. See the [Modification Guide](./modificationGuide.md) for customization options
