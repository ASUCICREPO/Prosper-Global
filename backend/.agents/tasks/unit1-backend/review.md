# ACoRN Unit 1 Backend CDK — Multi-Stack Infrastructure

This change implements the full backend infrastructure for ACoRN as three CDK stacks (AcornCoreStack, AcornHostingStack, AcornApiStack), 10 Python Lambda stubs, a Step Functions pipeline, and a REST API with Cognito auth. The approach follows the SportX multi-stack reference pattern: Core owns storage and auth, Hosting owns Amplify (conditionally), Api owns Lambdas, Step Functions, and API Gateway. Cross-stack references use `Fn.importValue` keyed by stack name. cdk-nag AwsSolutions checks are applied to every stack with documented suppressions.

Watch for: nothing blocking — verification evidence confirms build + synth pass with all 3 stacks present (confirmed). Single-origin CORS in Lambda stubs will need attention during the implementation phase (confirmed — non-blocking for stubs).

**Verdict**: APPROVED

## High-level view

Core holds stateful resources (S3, DynamoDB, KMS, Cognito) with `RETAIN` removal policies, isolating them from API-layer deploys. Hosting is conditional on `githubToken`/`githubRepo` context, deploying empty when neither is set. The Api stack wires 10 Lambdas with per-function least-privilege IAM, a 9-stage Step Functions pipeline with retry+catch on every state, and a REST API with Cognito authorizer and access logging.

IAM is prefix-scoped for S3 and table-scoped for DynamoDB. Services without resource-level permissions (Transcribe, Comprehend, Translate) use wildcard resources with cdk-nag suppressions that document the API limitation. Bedrock IAM covers cross-region routing across `us-east-1`, `us-east-2`, and `us-west-2`. KMS key rotation is enabled. Cognito enforces length 8 + all character types. No admin group, per the user's request.

Lambda stubs are uniform: `logging` module (not print), `os.environ.get` for all config, structured JSON log output, CORS headers on every response including errors, and TODO docstrings describing the implementation plan. The pipeline start endpoint uses a direct AWS integration to Step Functions rather than proxying through a Lambda.

<details>
<summary>Issues (0)</summary>

No blocking issues found. Non-blocking observations documented in details section.

</details>

<details>
<summary>Details</summary>

## Single-origin CORS in Lambda responses

Every Lambda stub computes `CORS_HEADERS` using `ALLOWED_ORIGINS.split(',')[0]` — only the first origin makes it into the `Access-Control-Allow-Origin` header. When the Amplify URL and `localhost:3000` are both in the comma-separated env var, requests from the second origin will fail CORS at the browser. The implementation phase will need to inspect the request's `Origin` header and reflect the matching allowed origin. The same pattern appears in the API Gateway's Step Functions integration response templates. (confirmed — visible in all 10 handler.py files and api-construct.ts)

</details>

<details>
<summary>File map</summary>

| File | Change |
|---|---|
| `bin/backend.ts` | Multi-stack entry point with env, CORS origins, dependency chain |
| `lib/core-stack.ts` | AcornCoreStack — storage + auth constructs, 11 CfnOutputs, cdk-nag |
| `lib/hosting-stack.ts` | AcornHostingStack — conditional Amplify hosting for Next.js |
| `lib/api-stack.ts` | AcornApiStack — 10 Lambdas, pipeline + API constructs, IAM, cdk-nag |
| `lib/constructs/storage-construct.ts` | S3 (data + logs), DynamoDB (assessments + token-map), KMS key |
| `lib/constructs/auth-construct.ts` | Cognito User Pool, Client, Identity Pool, authenticated role |
| `lib/constructs/pipeline-construct.ts` | Step Functions 9-stage chain with retry + catch |
| `lib/constructs/api-construct.ts` | REST API, Cognito authorizer, 5 routes, SF direct integration |
| `lambda/upload-validator/handler.py` | Stub — validates metadata, stores audio |
| `lambda/transcribe-starter/handler.py` | Stub — starts Transcribe jobs |
| `lambda/transcribe-handler/handler.py` | Stub — processes transcription results |
| `lambda/translator/handler.py` | Stub — Translate + Claude fallback |
| `lambda/redactor/handler.py` | Stub — 4-method union PII detection |
| `lambda/extractor/handler.py` | Stub — Claude structured extraction |
| `lambda/aggregator/handler.py` | Stub — group by location |
| `lambda/report-generator/handler.py` | Stub — HTML dashboard generation |
| `lambda/notifier/handler.py` | Stub — SES email notification |
| `lambda/evaluator/handler.py` | Stub — WER/PII recall test harness |
| `lib/backend-stack.ts` | Deleted (replaced by core/hosting/api stacks) |
| `package.json` | cdk-nag ^2.38.2 in dependencies |

Full diff: local workspace changes, no PR.

</details>
