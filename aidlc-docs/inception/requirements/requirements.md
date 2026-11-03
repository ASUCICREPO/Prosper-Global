# ACoRN Pipeline — Requirements Document

## Intent Analysis

- **User Request**: Build the ACoRN (Automated Community-based Rapid Needs) pipeline — fix CDK bootstrap error, implement full infrastructure, create deployment pipeline (CodeBuild pattern from SportX reference), and build a Next.js frontend dashboard
- **Request Type**: New Project (building from scaffold)
- **Scope Estimate**: System-wide — multi-stack CDK backend, 10 Lambda functions, Step Functions orchestration, full frontend dashboard, CI/CD pipeline
- **Complexity Estimate**: Complex — multiple AWS services, multi-stack CDK, serverless pipeline, Cognito auth, Whisper fallback, full-featured frontend

---

## Functional Requirements

### FR-01: CDK Infrastructure (Multi-Stack Architecture)

The backend MUST be organized into multiple CDK stacks following the SportX pattern:

- **AcornCoreStack**: Foundation resources
  - S3 bucket with prefixes: `raw/`, `work/`, `clean/`, `review-flagged/`
  - S3 access logs bucket
  - DynamoDB `assessments` table
  - DynamoDB `token-map` table (KMS encrypted)
  - KMS key for token-map encryption
  - Cognito User Pool and Identity Pool
  - IAM roles for Lambda functions (least-privilege, prefix-based S3 policies)

- **AcornHostingStack**: Frontend hosting
  - AWS Amplify app (connected to GitHub repo)
  - Environment variables from CfnOutput of other stacks

- **AcornApiStack**: API and compute layer
  - API Gateway (REST API v1 or HTTP API v2)
  - 10 Lambda functions (Python 3.12, stubbed with placeholder logic)
  - Step Functions state machine orchestrating the 7-stage pipeline
  - SES notification (placeholder, disabled for now)

Stack dependency chain: Core → Hosting → Api

### FR-02: Lambda Functions (Stubbed)

All 10 Lambda functions MUST be created with proper CDK definitions, IAM roles, and environment variables, but with **stub implementations** that:
- Accept the expected input format
- Log the invocation with structured JSON logging
- Return a well-formed response with mock/placeholder data
- Include TODO comments marking where real logic will be added

Lambda functions:
1. **upload-validator** — validates metadata, stores audio in S3 `raw/` prefix
2. **transcribe-starter** — starts AWS Transcribe jobs with speaker diarization
3. **transcribe-handler** — processes completed transcriptions (callback pattern)
4. **translator** — AWS Translate + Claude fallback for Burmese/Kurdish
5. **redactor** — Union of 4 PII detection methods (regex, Comprehend PII, Comprehend Entities, Claude)
6. **extractor** — Claude extracts structured needs assessment data
7. **aggregator** — groups data by location
8. **report-generator** — creates Karamoja style dashboards
9. **notifier** — SES email notification (stub only, disabled)
10. **evaluator** — WER/PII recall test harness

### FR-03: Step Functions State Machine

A Step Functions state machine MUST orchestrate the pipeline:
```
Upload → Transcribe Start → Transcribe Handle → Translate → Redact → Extract → Aggregate → Report → Notify
```
- Error handling with retry and catch blocks
- State transitions pass data between Lambda invocations
- Parallel branches where pipeline stages are independent

### FR-04: Whisper Fallback Architecture

The `transcribe-starter` Lambda MUST include architecture for a Whisper fallback:
- When a language is not supported by AWS Transcribe (e.g., Burmese my-MM), route to a Whisper-based endpoint
- Initial implementation: stub that logs a warning and returns a placeholder response
- Architecture MUST support future SageMaker endpoint integration
- CDK MUST define the IAM permissions and environment variables needed for the fallback path

### FR-05: Frontend Dashboard

A Next.js frontend (downgraded to version 14 or 15 for Amplify compatibility) MUST include:
- **Upload form**: Audio file picker, language selector (French, Spanish, Swahili, Arabic, Burmese), metadata fields (assesment name, location, date), upload progress indicator
- **Pipeline status tracking**: Real-time status of each processing stage per upload (Upload → Transcribe → Translate → Redact → Extract → Aggregate → Report)
- **Report viewing/download**: View generated reports, download as PDF or png file
- **Authentication**: Cognito-integrated sign-in/sign-up flow
- **Responsive design**: Mobile-first, Tailwind CSS styling

### FR-06: Authentication (Cognito)

- Cognito User Pool with email-based sign-up
- Admin user group with elevated permissions
- JWT token validation on all API endpoints
- Frontend integrates with Amplify Auth library for sign-in/sign-up flows
- CORS configured for Amplify app URL + localhost:3000

### FR-07: Deployment Pipeline (CodeBuild)

Following the SportX pattern:
- **deploy.sh** at project root: Creates CodeBuild project, stores secrets, starts build
- **destroy.sh** at project root: Tears down all stacks and resources
- **buildspec.yml** at project root: Installs dependencies, bootstraps CDK, deploys all stacks
- **Local CDK**: `bin/backend.ts` MUST have account/region set via `CDK_DEFAULT_ACCOUNT`/`CDK_DEFAULT_REGION` env vars so `cd backend && cdk bootstrap && cdk deploy` works locally
- CodeConnections for GitHub App authentication (no stored PATs)

---

## Non-Functional Requirements

### NFR-01: Security (SECURITY Extension Enabled — All Rules Enforced)

- All SECURITY rules (SECURITY-01 through SECURITY-15) are **blocking constraints**
- Encryption at rest on all data stores (S3, DynamoDB, KMS)
- Encryption in transit (TLS 1.2+ enforced, S3 enforceSSL)
- Least-privilege IAM (no wildcard actions/resources)
- Input validation on all API endpoints
- Structured logging (no PII in logs)
- HTTP security headers on frontend
- Cognito password policy with MFA for admin
- Fail-closed error handling
- Dependency pinning with lock files

### NFR-02: Testing (PBT Extension Enabled — All Rules Enforced)

- All PBT rules (PBT-01 through PBT-10) are **blocking constraints**
- Python: Hypothesis framework for PBT
- TypeScript: fast-check framework for PBT
- Property identification during functional design
- Round-trip, invariant, and idempotency tests where applicable
- Domain-specific generators for test data
- PBT complements example-based tests (both required for critical paths)

### NFR-03: Performance

- Lambda timeout: appropriate per function (upload-validator short, report-generator longer)
- Step Functions: handle long-running Transcribe jobs via callback pattern
- Frontend: Next.js optimized with dynamic imports, image optimization
- API: rate limiting on public endpoints

### NFR-04: Scalability

- DynamoDB PAY_PER_REQUEST billing
- Lambda concurrency appropriate for expected load
- S3 lifecycle policies for old audio files (future consideration)

### NFR-05: Observability

- Structured JSON logging in all Lambdas (Python `logging` module)
- CloudWatch log groups with 90-day retention
- API Gateway access logging enabled
- Step Functions execution history

### NFR-06: Cost Optimization

- Serverless-first (no EC2/ECS unless required)
- PAY_PER_REQUEST DynamoDB
- S3 intelligent tiering (future consideration)
- Lambda ARM64 architecture where possible

---

## Technical Decisions

| Decision | Choice | Rationale |
|---|---|---|
| CDK Architecture | Multi-stack (Core → Hosting → Api) | Follows SportX pattern, separation of concerns |
| Frontend Framework | Next.js 14 or 15 (App Router) | Amplify compatibility (16 not supported) |
| Authentication | Cognito User Pools | Consistent with SportX, managed auth |
| Deployment | CodeBuild + local CDK | CI/CD for production, local for development |
| Lambda Runtime | Python 3.12 | Project requirement, latest supported |
| PII Handling | Union of 4 methods (regex, Comprehend PII, Comprehend Entities, Claude) | Maximizes recall (96% in POC) |
| Claude Model | us.anthropic.claude-sonnet-4-5-20250929-v1:0 | Cross-region inference profile |
| Notifications | Skipped for now | User decision — manual dashboard check |
| Burmese Transcription | Whisper fallback architecture (stub initially) | AWS Transcribe doesn't support Burmese |
| Security Extension | Enabled (all rules) | Production-grade application |
| PBT Extension | Enabled (all rules) | Business logic, data transformations present |

---

## AWS Resources Summary

| Resource | CDK Stack | Details |
|---|---|---|
| S3 Bucket (data) | AcornCoreStack | Prefixes: raw/, work/, clean/, review-flagged/ |
| S3 Bucket (access logs) | AcornCoreStack | Server access logging |
| DynamoDB (assessments) | AcornCoreStack | PAY_PER_REQUEST, PITR, encrypted |
| DynamoDB (token-map) | AcornCoreStack | KMS encrypted, PAY_PER_REQUEST |
| KMS Key | AcornCoreStack | For token-map encryption |
| Cognito User Pool | AcornCoreStack | Email sign-up, admin group |
| Cognito Identity Pool | AcornCoreStack | Frontend AWS credential federation |
| Amplify App | AcornHostingStack | Next.js 14/15 SSR, GitHub connected |
| API Gateway | AcornApiStack | REST or HTTP API |
| 10 Lambda Functions | AcornApiStack | Python 3.12, ARM64 |
| Step Functions | AcornApiStack | Pipeline orchestration |
| IAM Roles | AcornApiStack | Per-Lambda, least privilege |

---

## Supported Languages

| Language | Code | Transcription | Translation |
|---|---|---|---|
| French | fr-FR | AWS Transcribe | AWS Translate |
| Spanish | es-US | AWS Transcribe | AWS Translate |
| Swahili | sw-KE | AWS Transcribe | AWS Translate |
| Arabic | ar-AE | AWS Transcribe | AWS Translate |
| Burmese | my-MM | Whisper fallback (stub) | Claude fallback |

---

## Out of Scope (Current Phase)

- Full Lambda implementation (stubs only for now)
- SES email notifications (disabled)
- Burmese Whisper SageMaker endpoint (stub architecture only)
- S3 lifecycle policies
- Production monitoring dashboards
- Multi-region deployment
