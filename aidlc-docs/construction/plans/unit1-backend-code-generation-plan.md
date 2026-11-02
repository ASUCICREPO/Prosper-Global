# Unit 1: Backend Infrastructure — Code Generation Plan

## Unit Context
- **Unit**: Backend Infrastructure (3 CDK stacks + 10 Lambda stubs + Step Functions)
- **Target**: `backend/` directory
- **Language**: TypeScript (CDK), Python (Lambda stubs)
- **Dependencies**: None (this is the foundation unit)
- **Reference**: SportX project multi-stack pattern

## Code Generation Steps

### Step 1: Project Setup
- [x] Run `npm install` in `backend/`
- [x] Update `backend/package.json` — ensure `cdk-nag` is in dependencies
- [x] Create `backend/lambda/` directory for Python Lambda stubs

### Step 2: CDK Entry Point
- [x] Rewrite `backend/bin/backend.ts` — multi-stack entry point with env from `CDK_DEFAULT_ACCOUNT`/`CDK_DEFAULT_REGION`, CORS origins from context, stack dependency chain (Core → Hosting → Api)

### Step 3: Core Stack — Storage Construct
- [x] Create `backend/lib/constructs/storage-construct.ts`
  - S3 data bucket with `enforceSSL: true`, CORS, prefixes (raw/, work/, clean/, review-flagged/)
  - S3 access logs bucket
  - DynamoDB `assessments` table (PAY_PER_REQUEST, PITR, encrypted)
  - DynamoDB `token-map` table (KMS encrypted, PAY_PER_REQUEST)
  - KMS key for token-map encryption

### Step 4: Core Stack — Auth Construct
- [x] Create `backend/lib/constructs/auth-construct.ts`
  - Cognito User Pool (email sign-up, password policy, MFA optional)
  - Cognito User Pool Client
  - No admin group (per user request)
  - Identity Pool for frontend AWS credential federation

### Step 5: Core Stack
- [x] Create `backend/lib/core-stack.ts` (AcornCoreStack)
  - Uses StorageConstruct and AuthConstruct
  - CfnOutput for bucket name, table names, user pool ID, identity pool ID
  - cdk-nag Aspects applied

### Step 6: Hosting Stack
- [x] Create `backend/lib/hosting-stack.ts` (AcornHostingStack)
  - Amplify app connected to GitHub (token from context)
  - Main branch auto-build
  - Environment variables from Core stack outputs
  - CfnOutput for Amplify app URL and app ID
  - Platform: WEB_COMPUTE

### Step 7: Lambda Stubs (Python)
- [x] Create 10 Lambda function directories with stub handlers:
  - `backend/lambda/upload-validator/handler.py`
  - `backend/lambda/transcribe-starter/handler.py`
  - `backend/lambda/transcribe-handler/handler.py`
  - `backend/lambda/translator/handler.py`
  - `backend/lambda/redactor/handler.py`
  - `backend/lambda/extractor/handler.py`
  - `backend/lambda/aggregator/handler.py`
  - `backend/lambda/report-generator/handler.py`
  - `backend/lambda/notifier/handler.py`
  - `backend/lambda/evaluator/handler.py`
- [x] Each stub: structured JSON logging, accepts expected input, returns well-formed response with mock data, TODO comments

### Step 8: API Stack — Pipeline Construct
- [x] Create `backend/lib/constructs/pipeline-construct.ts`
  - Step Functions state machine (Upload → Transcribe Start → Transcribe Handle → Translate → Redact → Extract → Aggregate → Report → Notify)
  - Error handling with retry and catch
  - State transitions passing data between stages

### Step 9: API Stack — API Construct
- [x] Create `backend/lib/constructs/api-construct.ts`
  - API Gateway (REST API)
  - Endpoints: POST /upload, GET /status/{id}, GET /reports, GET /reports/{id}, POST /pipeline/start
  - CORS configured for Amplify URL + localhost:3000
  - Cognito authorizer

### Step 10: API Stack
- [x] Create `backend/lib/api-stack.ts` (AcornApiStack)
  - 10 Lambda function definitions (Python 3.12, ARM64 detection)
  - Uses PipelineConstruct and ApiConstruct
  - Least-privilege IAM per Lambda (S3 prefix-based, DynamoDB table-specific)
  - Environment variables: bucket name, table names, region
  - CfnOutput for API URL, state machine ARN
  - cdk-nag Aspects applied

### Step 11: Remove Old Scaffold
- [x] Remove `backend/lib/backend-stack.ts` (replaced by core/hosting/api stacks)
- [x] Update `backend/test/` if needed

### Step 12: Build & Synth Verification
- [x] Run `cd backend && npm run build` — TypeScript compiles (exit 0)
- [x] Run `cd backend && cdk synth` — passes with cdk-nag (exit 0)
- [x] Fix any cdk-nag findings or add documented suppressions
