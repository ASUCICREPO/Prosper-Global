# ACoRN

ACoRN turns field interview recordings into anonymized transcripts and consolidated community consultation reports. Field officers record interviews offline and upload them later through a web app. Each recording is transcribed, translated to English, stripped of personal details, analysed for needs, and added to a program-wide report written with Claude on Amazon Bedrock. It is built for Prosper Global's program staff, who need to read hundreds of interviews in several languages without exposing the people who gave them.

---

## Disclaimers

Customers are responsible for making their own independent assessment of the information in this document. This document:

(a) is for informational purposes only,

(b) references AWS product offerings and practices, which are subject to change without notice,

(c) does not create any commitments or assurances from AWS and its affiliates, suppliers or licensors. AWS products or services are provided "as is" without warranties, representations, or conditions of any kind, whether express or implied. The responsibilities and liabilities of AWS to its customers are controlled by AWS agreements, and this document is not part of, nor does it modify, any agreement between AWS and its customers, and

(d) is not to be considered a recommendation or viewpoint of AWS.

Additionally, you are solely responsible for testing, security and optimizing all code and assets on GitHub repo, and all such code and assets should be considered:

(a) as-is and without warranties or representations of any kind,

(b) not suitable for production environments, or on production or other critical data, and

(c) to include shortcuts in order to support rapid prototyping such as, but not limited to, relaxed authentication and authorization and a lack of strict adherence to security best practices.

All work produced is open source. More information can be found in the GitHub repo.

---

## Table of Contents

| Index                                               | Description                                              |
| :-------------------------------------------------- | :------------------------------------------------------- |
| [High Level Architecture](#high-level-architecture) | High level overview illustrating component interactions  |
| [Deployment Guide](#deployment-guide)               | How to deploy the project                                |
| [User Guide](#user-guide)                           | End-user instructions and walkthrough                    |
| [API Documentation](#api-documentation)             | Documentation on the APIs the project uses               |
| [Directories](#directories)                         | General project directory structure                      |
| [Modification Guide](#modification-guide)           | Guide for developers extending the project               |
| [Cost Estimate](#cost-estimate)                     | Estimated monthly AWS cost by usage                      |
| [Future Improvements](#future-improvements)         | Features planned for later                               |
| [Data Retention](#data-retention)                   | How long each kind of data is kept                       |
| [Troubleshooting](#troubleshooting)                 | Common issues and solutions                              |
| [Removing Commit History](#removing-commit-history) | Steps to clean commit history when using as a template   |
| [Credits](#credits)                                 | Contributors and acknowledgments                         |
| [License](#license)                                 | License information                                      |

---

## High Level Architecture

A Next.js web app (static files on S3 behind CloudFront) signs users in with Amazon Cognito and uploads audio straight to S3 with presigned URLs. Each upload starts one AWS Step Functions run per recording. The run calls a chain of Lambda functions: speech to text (Amazon Transcribe, with a WhisperX backup on a SageMaker GPU endpoint that scales to zero), translation (Amazon Translate, Claude as fallback), anonymization (rules, Amazon Comprehend and Claude), and needs extraction (Claude on Amazon Bedrock). When the last recording of an upload batch finishes, a report Lambda writes a new version of the program-wide report with Claude and stores it as HTML in S3. Data is held in one S3 data bucket (`raw/`, `work/`, `clean/`, `reports/`, `models/`) and three DynamoDB tables.

![Architecture Diagram](./docs/media/architecture.png)

For a detailed explanation of the architecture and architectural decisions, see the [Architecture Deep Dive](./docs/architectureDeepDive.md).

---

## Deployment Guide

For complete deployment instructions, see the [Deployment Guide](./docs/deploymentGuide.md).

**Quick Start** (needs AWS credentials, Node.js 22, and Bedrock access to the Claude model; see the guide for details and the optional Whisper backup):
1. Install and bootstrap: `cd backend && npm install`, then `cdk bootstrap aws://<your-account-id>/<region>`.
2. Deploy the stacks: `npx cdk deploy AcornCoreStack AcornHostingStack AcornApiStack`.
3. Build and publish the site, then create your first user in the Cognito console: `bash backend/scripts/deploy-frontend.sh`.

`./deploy.sh` is an alternative that runs the same deployment remotely in AWS CodeBuild, including publishing the website. CDK must be bootstrapped once by an administrator first (see the guide).

---

## User Guide

For detailed usage instructions, see the [User Guide](./docs/userGuide.md).

---

## API Documentation

For complete API reference, see the [API Documentation](./docs/APIDoc.md).

---

## Modification Guide

For developers looking to extend or modify this project, see the [Modification Guide](./docs/modificationGuide.md).

---

## Cost Estimate

A 30-minute recording costs about **$1.23** to process (about $0.04 per minute of audio), plus about $4 a month in fixed costs. 200 recordings a month come to about **$265**. See the [Cost Estimate](./docs/costEstimate.md) for the breakdown and scaling.

---

## Future Improvements

Features planned for later, including deleting data and authorised access to original transcripts, are listed in [Future Improvements](./docs/future-improvements/README.md).

---

## Data Retention

ACoRN keeps identifying data for **90 days** and anonymized data until someone deletes it.

| Data | Where | Kept for |
| :--- | :--- | :--- |
| Original audio | S3 `raw/` | 90 days |
| Working files that are not anonymized (transcripts in the original language, translations, Whisper output) | S3 `work/` | 90 days |
| Personal details removed during anonymization (the original text behind each `[PII-…]` token) | DynamoDB token-map table, KMS-encrypted | 90 days (DynamoDB TTL on `expiresAt`) |
| Application and API logs | CloudWatch Logs | 90 days |
| Anonymized transcripts and analysis notes | S3 `clean/` | Until deleted |
| Reports | S3 `reports/` and the programs table | Until deleted |

Expired S3 objects are removed by lifecycle rules, including old object versions (the bucket is versioned). DynamoDB usually deletes expired token-map items within 48 hours of their expiry time. Point-in-time recovery keeps restorable copies of the DynamoDB tables for up to 35 days. To change a period, see `backend/lib/constructs/storage-construct.ts` (S3 and token map), `TOKEN_MAP_RETENTION_DAYS` in `backend/lambda/redactor/handler.py`, and the log groups in `backend/lib/api-stack.ts`.

---

## Directories

```
├── backend/
│   ├── bin/
│   │   └── backend.ts                 # CDK app: the four stacks
│   ├── lambda/
│   │   ├── _common/python/            # shared layer: common.py, figures.py
│   │   ├── upload-validator/          # POST /upload, POST /pipeline/start, GET /status
│   │   ├── program-manager/           # programs, transcripts, per-recording analysis
│   │   ├── transcribe-starter/        # starts Amazon Transcribe
│   │   ├── transcribe-handler/        # result check, quality gate, Whisper backup
│   │   ├── translator/                # Amazon Translate / Claude
│   │   ├── redactor/                  # anonymization, location detection
│   │   ├── extractor/                 # needs extraction with Claude
│   │   ├── report-generator/          # versioned program reports
│   │   ├── notifier/                  # placeholder (no email is sent)
│   │   └── evaluator/                 # placeholder (WER / PII recall harness)
│   ├── lib/
│   │   ├── core-stack.ts              # storage and auth
│   │   ├── hosting-stack.ts           # S3 + CloudFront website
│   │   ├── api-stack.ts               # Lambdas, Step Functions, API Gateway
│   │   ├── whisper-stack.ts           # optional SageMaker Whisper endpoint
│   │   └── constructs/                # storage, auth, api, pipeline constructs
│   ├── scripts/
│   │   ├── deploy-frontend.sh         # build and publish the static site
│   │   └── upload-whisper-model.sh    # copy the Whisper model into S3
│   ├── test/                          # pytest files and CDK tests (backend.test.ts)
│   ├── cdk.json
│   ├── package.json
│   ├── pytest.ini                     # Python test settings
│   ├── requirements-dev.txt           # Python test dependencies
│   └── tsconfig.json
├── frontend/
│   ├── app/                           # Next.js App Router pages
│   ├── components/                    # auth, layout, programs, recordings, reports, upload, ui
│   ├── contexts/ hooks/ lib/ types/   # auth context, data hooks, API client and services
│   ├── public/
│   └── package.json
├── docs/
│   ├── architectureDeepDive.md
│   ├── deploymentGuide.md
│   ├── userGuide.md
│   ├── APIDoc.md
│   ├── modificationGuide.md
│   ├── projectClosure.md
│   ├── costEstimate.md
│   ├── future-improvements/           # one doc per planned feature
│   └── media/
│       └── architecture.png
├── buildspec.yml                      # CodeBuild deployment steps
├── deploy.sh                          # deploy through CodeBuild
├── destroy.sh                         # remove the stacks (and optionally all data)
├── LICENSE
└── README.md
```

### Directory Explanations:

1. **backend/** - Infrastructure as code and serverless functions
   - `bin/` - CDK app entry point
   - `lambda/` - Python 3.13 Lambda handlers, one folder per function, plus the shared layer
   - `lib/` - CDK stack and construct definitions
   - `scripts/` - helper scripts for the site and the Whisper model
   - `test/` - Python tests for the handlers and Jest tests for the CDK stacks

2. **frontend/** - Next.js 15 static-export web app
   - `app/` - pages: programs, upload, recordings, reports
   - `components/`, `hooks/`, `lib/` - UI, data fetching and the API client

3. **docs/** - Project documentation
   - `media/` - Images and diagrams for documentation

---

## Troubleshooting

See the [Deployment Guide](./docs/deploymentGuide.md#troubleshooting) and the [User Guide](./docs/userGuide.md#troubleshooting) for more detail.

### CDK Deployment Fails

1. Run `npx cdk synth` from `backend/` to check for issues (cdk-nag findings appear here).
2. Verify AWS credentials: `aws sts get-caller-identity`.
3. Ensure CDK is bootstrapped: `cdk bootstrap aws://<your-account-id>/<region>`.
4. Review CloudFormation events in the AWS Console.

### Pipeline Steps Fail With Access Denied From Bedrock

The Claude model must be available to your account in the deployment region. The model ID is set in `backend/lib/api-stack.ts` (`claudeModelId`).

### Frontend Can't Connect to Backend

**Issue**: the browser shows CORS errors or cannot reach the API.

1. Check the `NEXT_PUBLIC_*` values the site was built with (`deploy-frontend.sh` reads them from the stack outputs).
2. The site URL must be in the allowed origins. Deploy `AcornCoreStack` and `AcornApiStack` with `-c siteUrl=<your-site-url>`, and pass it on every later deploy of those stacks.

---

## Removing Commit History

When using this as a template for a new repo, you can strip the entire commit history to start fresh with a single initial commit:

```bash
git checkout --orphan fresh-start
git add -A
git commit -m "Initial commit"
git remote add new-origin https://github.com/REPO_OWNER/REPO_NAME.git
git branch -D main
git branch -m main
git push origin main --force
```

> **Warning:** `--force` rewrites the remote branch history. Only do this on a repo you own and before collaborators have cloned it.

---

## Credits

This application was developed by the ASU AI Cloud Innovation Center (CIC) for Prosper Global, powered by AWS.

**AWS Leads**
- Arun Arunachalam – Sr. Solutions Architect

- Rachel Hayden – Project Manager/Partner Engagements Lead

- Shawna Piper – Innovation Lead

**ASU Team**
- Ankitha Reddy Mekala – Full Stack Developer

- Jenny Nguyen – UI/UX Designer

---

## License

This project is licensed under the MIT License - see the [LICENSE](./LICENSE) file for details.
