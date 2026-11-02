# Unit 1 Backend — Verification Results

## 1. `npm run build` — Exit 0 ✅

```
> backend@0.1.0 build
> tsc

(no errors)
```

## 2. `npx cdk synth` — Exit 0 ✅

```
Successfully synthesized to C:\Users\ANKITHA REDDY\Documents\CIC\Prosper-Global\backend\cdk.out
Supply a stack id (AcornCoreStack, AcornHostingStack, AcornApiStack) to display its template.
```

## 3. All 3 Stacks Present ✅

- **AcornCoreStack** — S3 (data + access-logs), DynamoDB (assessments + token-map), KMS key, Cognito (User Pool, Client, Identity Pool)
- **AcornHostingStack** — Amplify hosting (conditional on githubToken/githubRepo context)
- **AcornApiStack** — 10 Lambda functions, Step Functions state machine, API Gateway REST API with Cognito authorizer

## Environment

- CDK CLI: 2.1147.0
- aws-cdk-lib: latest (compatible with CDK CLI)
- cdk-nag: 2.38.2 (v2 for NagSuppressions API)
- TypeScript: ~5.6.3
- Node.js: (system)

## cdk-nag Findings

All cdk-nag findings resolved via NagSuppressions with ADR reasons:
- COG2: MFA not required for MVP (humanitarian field worker access)
- COG8: Plus tier not needed for MVP
- S1: Access logs bucket cannot log itself
- IAM4: AWSLambdaBasicExecutionRole standard pattern
- IAM5: Various prefix-scoped wildcards + Transcribe/Comprehend/Translate resource-level permission limitations
- L1: Python 3.12 is specified runtime
- APIG2: Request validation deferred to Lambda implementation phase
- APIG3: WAF not required for MVP internal tool
- SF1: Step Functions logging deferred to implementation phase
