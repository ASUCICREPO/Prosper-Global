# AWS Prerequisites

This document lists everything you (the client) need to have ready in your AWS environment **before** the deployment team can deploy ACoRN. It covers account setup, access, service enablement, and cost awareness.

> **Once these prerequisites are met**, the team will follow [`deploymentGuide.md`](./deploymentGuide.md) to deploy the application. This document does not repeat those deployment steps or CLI commands — it is about getting your AWS account ready beforehand.

---

## Table of Contents

- [1. AWS Account Requirements](#1-aws-account-requirements)
- [2. AWS Region](#2-aws-region)
- [3. IAM / Access Requirements](#3-iam--access-requirements)
- [4. AWS CLI and CDK Bootstrap](#4-aws-cli-and-cdk-bootstrap)
- [5. Service-Specific Prerequisites and Quotas](#5-service-specific-prerequisites-and-quotas)
- [6. Networking](#6-networking)
- [7. Secrets and Credentials You Must Provide](#7-secrets-and-credentials-you-must-provide)
- [8. Cost Awareness](#8-cost-awareness)
- [9. Final Checklist](#9-final-checklist)

---

## 1. AWS Account Requirements

- [ ] **A dedicated AWS account** for ACoRN (recommended), or a clearly identified account/OU if you use AWS Organizations. Deploying into a shared account used by other workloads is possible but makes cost tracking and access control harder.
- [ ] **Root user secured with MFA.** The AWS account root user should not be used for day-to-day work; enable multi-factor authentication on it and keep its credentials stored securely (e.g., a password manager), used only for account-level tasks.
- [ ] **Billing set up.** A valid payment method on file and billing alerts/budgets configured (AWS Budgets) so you're notified if spend exceeds an expected threshold.
- [ ] **A support plan.** AWS Basic Support is free and sufficient to get started. If you want faster response times on production issues, consider **Developer** or **Business** support ($29/month minimum or percentage-based, whichever is greater). This is optional but recommended once ACoRN is handling real interview data.
- [ ] **An administrator contact** on your side who can create IAM users/roles and respond to AWS account notifications (billing, security).

---

## 2. AWS Region

ACoRN should be deployed in a **US region**, with **`us-east-1` (N. Virginia) recommended** — this is consistent with the deployment guide's guidance. This is required because:

- ACoRN calls the Bedrock cross-region inference profile `us.anthropic.claude-sonnet-4-6`, which routes across `us-east-1`, `us-east-2`, and `us-west-2`. Model access must be enabled in the deployment region (see Section 5).
- Other AWS services used (Transcribe, Translate, Comprehend, Lambda, API Gateway, DynamoDB, S3, Cognito, CloudFront, Step Functions, and optionally SageMaker) are all generally available in `us-east-1`.

If you have a data-residency requirement that rules out `us-east-1`, let the deployment team know before deployment begins — this would require re-evaluating Bedrock regional availability.

---

## 3. IAM / Access Requirements

- [ ] **An IAM identity (user or role) for the deployment team** with sufficient permissions to:
  - Bootstrap and deploy AWS CDK stacks (CloudFormation, IAM role creation, and the specific services below)
  - Create and run the AWS CodeBuild project and its IAM role used by `deploy.sh`
  - Sign in via the AWS Console (for CloudShell-based deployment) or via `aws configure` / `aws sso login` (for local deployment)
- [ ] **Decide who gets console/CLI access**:
  - **Deployment team**: needs the elevated access above, for deployment only (not necessarily long-term).
  - **Application administrators** (your staff): need Cognito console access to invite/manage users (see [Adding Users](./deploymentGuide.md#adding-users)) and, optionally, read-only CloudFormation/CloudWatch access to check deployment status and logs.
  - **End users of ACoRN**: do **not** need any AWS Console or CLI access — they only use the web application via their browser.
- [ ] **Least-privilege guidance**: Deployment access can be scoped down after initial bootstrap. `deploy.sh` itself creates and uses a dedicated, least-privilege `acorn-codebuild-role` that can only assume the CDK bootstrap roles, publish the website, and manage its own build artifacts and logs — it does not need account-wide administrator access to run repeatedly. An administrator-level identity is primarily needed for the one-time CDK bootstrap and initial setup.

---

## 4. AWS CLI and CDK Bootstrap

These are consistent with what [`deploymentGuide.md`](./deploymentGuide.md) states:

- [ ] **AWS CLI v2.x** installed and signed in to the target account (`aws configure` or `aws sso login`) — **only required if deploying from a local terminal.** If deploying from **AWS CloudShell**, nothing needs to be installed locally.
- [ ] **Git** installed (local deployment only) — and Bash available (Git Bash or WSL on Windows).
- [ ] **CDK bootstrap**: the deployment script bootstraps the CDK (`CDKToolkit` CloudFormation stack) automatically, once per account/region, the first time it runs. You do not need to run this yourself, but the IAM identity used for deployment must have permission to create it.
- [ ] Confirm which AWS account and region you're deploying into (`aws sts get-caller-identity`, `aws configure get region`) before the first deployment, to avoid deploying to the wrong place.

> Node.js, the CDK CLI, Docker, and Python are **not** required on your machine — the build runs inside AWS CodeBuild.

> **No GitHub setup needed.** `deploy.sh` packages the code from your local checkout (`git archive`) and uploads it to a private S3 bucket in your own account. There is no GitHub token, GitHub App, or connection to authorize.

---

## 5. Service-Specific Prerequisites and Quotas

Review this table and complete the items that apply. This reflects the AWS services actually used by the ACoRN CDK stacks (`AcornCoreStack`, `AcornHostingStack`, `AcornApiStack`, and the optional `AcornWhisperStack`).

| AWS Service | Used For | Prerequisite / Quota to Check | Client Action Needed? |
|---|---|---|---|
| **Amazon Bedrock** | Claude Sonnet 4.6 for translation fallback, PII redaction, extraction, and report generation | Model access must be explicitly enabled in the Bedrock console ("Model access") for Claude Sonnet 4.6, in the deployment region, before the first recording is processed | **Yes** — enable model access |
| **AWS Lambda** | 10 functions running the processing pipeline (upload, transcribe, translate, redact, extract, report, notify, evaluate) | Default concurrent execution quota (1,000/account) is normally sufficient for this workload; no action needed unless you expect very high concurrent usage | No (unless high-volume) |
| **Amazon API Gateway** | REST API for the frontend to call the backend | No custom domain is used by default (CloudFront's default domain is used for the site; the API uses its default `execute-api` domain) — no SSL certificate or Route 53 hosted zone is required unless you later request a custom domain | No, unless a custom domain is requested |
| **Amazon CloudFront + S3 (hosting)** | Hosts the static frontend website | Uses CloudFront's default `*.cloudfront.net` domain and certificate; no custom domain, SSL certificate, or Route 53 hosted zone needed for the default setup | No, unless a custom domain is requested |
| **Amazon Cognito** | User authentication (admin-invited users only, no public sign-up) | None — have the **first user's email address** ready; they receive an invitation with a temporary password | **Yes** — provide first user's email |
| **Amazon DynamoDB** | Stores assessment records, program records, and PII token mappings | Pay-per-request billing is used; no provisioned capacity to configure | No |
| **Amazon S3** | Stores raw audio, working files, redacted transcripts, and reports | No action — buckets and access-logging buckets are created automatically | No |
| **AWS KMS** | Encrypts the PII token-map table | No action — key is created automatically | No |
| **AWS Step Functions** | Orchestrates the multi-stage processing pipeline | No action | No |
| **Amazon Transcribe** | Speech-to-text (primary engine) | No action; available by default | No |
| **Amazon Translate** | Text translation | No action; available by default | No |
| **Amazon Comprehend** | PII/entity detection for redaction | No action; available by default | No |
| **Amazon SageMaker** *(optional — only if the Whisper backup speech-to-text engine is enabled)* | GPU endpoint (`ml.g4dn.xlarge`) for languages Amazon Transcribe can't handle reliably | Service Quotas → Amazon SageMaker → **"ml.g4dn.xlarge for endpoint usage"**. New accounts often default to **0** and must request an increase to at least **1** before enabling Whisper. This can take time to be approved by AWS, so request it early if you plan to use Whisper. | **Yes, only if using Whisper** |
| **Amazon SES** | Email notifications | Not yet active — the current notifier Lambda has no SES permissions configured (feature is stubbed for a future release). The default Cognito invitation email flow is used instead for user invites, which has a low daily sending limit. If high invitation volume is expected, plan to configure SES (domain verification, moving out of the sandbox) when this feature is enabled. | Not needed now; plan ahead if volume grows |
| **Amazon CloudWatch** | Logs and monitoring for all Lambda functions, API Gateway, and Step Functions | No action — log groups are created automatically with a 90-day retention policy | No |

---

## 6. Networking

ACoRN's current architecture does **not** use a VPC, NAT gateway, or custom security groups — all services (Lambda, API Gateway, DynamoDB, S3, Cognito, CloudFront, Step Functions, and the SageMaker Whisper endpoint) run outside a VPC using their AWS-managed networking. **No networking prerequisites are required on your part.**

If a future requirement introduces a VPC (e.g., for compliance reasons), this document will be updated accordingly.

---

## 7. Secrets and Credentials You Must Provide

ACoRN's backend has **no `.env` file and requires no third-party API keys** — all AI/ML capabilities (Bedrock, Transcribe, Translate, Comprehend) are native AWS services accessed through IAM permissions, not external API keys. Configuration is derived automatically from CDK outputs at deploy time.

What you do need to provide:

- [ ] **The first user's email address** — used by Cognito to send the initial account invitation (temporary password). There is no public sign-up page.
- [ ] **A decision on whether to enable the Whisper backup** — if yes, confirm the SageMaker quota from Section 5 has been requested/approved before deployment.

No frontend secrets need to be supplied by the client either — `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_AWS_REGION`, `NEXT_PUBLIC_USER_POOL_ID`, `NEXT_PUBLIC_USER_POOL_CLIENT_ID`, and `NEXT_PUBLIC_IDENTITY_POOL_ID` are all generated automatically from CDK stack outputs during deployment (see the Configuration Reference in `deploymentGuide.md`).

---

## 8. Cost Awareness

ACoRN is built on a serverless, pay-per-use architecture (Lambda, DynamoDB on-demand, S3, API Gateway, Step Functions), so costs scale with actual usage rather than fixed infrastructure. The main cost drivers are:

- Bedrock (Claude) invocations for translation fallback, redaction, extraction, and report generation
- Transcribe usage (per minute of audio processed)
- The optional SageMaker Whisper endpoint (GPU instance time, though it scales to zero when idle)
- S3 storage and CloudFront data transfer for the website and stored recordings/reports

**This document does not provide a cost estimate.** For a usage-based estimate, use the [AWS Pricing Calculator](https://calculator.aws/) with your expected recording volume and frequency, or ask the deployment team for a rough estimate based on your anticipated usage.

---

## 9. Final Checklist

Complete these items before the team can begin deployment:

- [ ] AWS account ready (dedicated or clearly identified), root user MFA enabled, billing/payment method configured
- [ ] Support plan decided (Basic is fine to start)
- [ ] Deployment region confirmed (recommended: `us-east-1`)
- [ ] IAM identity created for the deployment team with sufficient permissions for CDK bootstrap/deploy and CodeBuild
- [ ] Decided who on your team needs Cognito console access to manage users post-deployment
- [ ] AWS CLI installed and signed in (**only if deploying from a local terminal**, not CloudShell)
- [ ] **Amazon Bedrock model access enabled for Claude Sonnet 4.6** in the deployment region
- [ ] Decision made on enabling the Whisper backup speech-to-text engine
- [ ] If Whisper is enabled: SageMaker quota increase requested for `ml.g4dn.xlarge for endpoint usage` (at least 1)
- [ ] First user's email address ready for the initial Cognito invitation
- [ ] Reviewed the AWS Pricing Calculator for a rough cost expectation

Once every box above is checked, follow [`deploymentGuide.md`](./deploymentGuide.md) to deploy ACoRN.
