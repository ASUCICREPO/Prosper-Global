# AWS Prerequisites

This document lists everything you (the client) need to have ready in your AWS environment **before** the deployment team can deploy ACoRN. It covers account setup, access, service enablement, and cost awareness.

> **Once these prerequisites are met**, the team will follow [`deploymentGuide.md`](./deploymentGuide.md) to deploy the application. This document does not repeat those deployment steps or CLI commands — it is about getting your AWS account ready beforehand.

---

## Table of Contents

- [1. AWS Account Requirements](#1-aws-account-requirements)
- [2. AWS Region](#2-aws-region)
- [3. Service-Specific Prerequisites and Quotas](#3-service-specific-prerequisites-and-quotas)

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

- ACoRN calls the Bedrock cross-region inference profile `us.anthropic.claude-sonnet-4-6`, which routes across `us-east-1`, `us-east-2`, and `us-west-2`. Model access must be enabled in the deployment region (see Section 3).
- Other AWS services used (Transcribe, Translate, Comprehend, Lambda, API Gateway, DynamoDB, S3, Cognito, CloudFront, Step Functions, and optionally SageMaker) are all generally available in `us-east-1`.

If you have a data-residency requirement that rules out `us-east-1`, let the deployment team know before deployment begins — this would require re-evaluating Bedrock regional availability.

---

## 3. Service-Specific Prerequisites and Quotas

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
