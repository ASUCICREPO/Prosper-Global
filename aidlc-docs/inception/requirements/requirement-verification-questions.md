# ACoRN Pipeline — Requirements Verification Questions

Please answer the following questions to help clarify the requirements. Fill in your choice after each `[Answer]:` tag. If none of the options match, choose the last option (Other) and describe your preference.

---

## Question 1
The project context describes 10 Lambda functions, 4 CDK constructs, a Step Functions state machine, and a complete backend. However, the actual repo only contains an **empty CDK stack scaffold** (no Lambda code, no constructs, no resources defined). What is the scope of work?

A) Build ALL of it from scratch — implement the full ACoRN pipeline (all 10 Lambdas, all CDK constructs, Step Functions, API Gateway, DynamoDB, S3, KMS) as described in the project context
B) Build only the CDK infrastructure first (S3, DynamoDB, KMS, Step Functions, API Gateway, IAM roles) and stub out the Lambda functions with placeholder logic
C) Focus on deploying the existing scaffold first, then build incrementally — start with Upload → Transcribe → Translate flow only
D) Other (please describe after [Answer]: tag below)

[Answer]: 
B
---

## Question 2
For deployment, the SportX reference project uses a **CodeBuild-based deployment** (deploy.sh creates a CodeBuild project that runs buildspec.yml remotely — no local CDK or Node.js needed). Should the ACoRN project follow the same pattern?

A) Yes — follow the SportX pattern exactly (deploy.sh + buildspec.yml + CodeBuild + CodeConnections for GitHub)
B) Simpler approach — just fix the local CDK setup so `cd backend && cdk bootstrap && cdk deploy` works locally
C) Both — fix local CDK for development, AND set up CodeBuild for CI/CD deployment
D) Other (please describe after [Answer]: tag below)

[Answer]: 
C
---

## Question 3
The frontend is described as an "Amplify/Next.js upload interface." The current scaffold uses **Next.js 16.0.1**, which is NOT supported by AWS Amplify (supports 12-15 only). What should the frontend include?

A) Simple upload form — file picker, language selector, metadata fields, upload status. Downgrade to Next.js 14/15 for Amplify compatibility.
B) Full dashboard — upload form + real-time pipeline status tracking + report viewing/download. Downgrade to Next.js 14/15.
C) Minimal — just fix the Next.js version for now, build the frontend later
D) Other (please describe after [Answer]: tag below)

[Answer]: 
B
---

## Question 4
What authentication/authorization approach should be used?

A) AWS Cognito user pools (consistent with SportX pattern — sign-up, sign-in, admin roles)
B) API key-based access only (simpler, no user management)
C) No authentication for now (development/testing phase — add later)
D) Other (please describe after [Answer]: tag below)

[Answer]: 
A
---

## Question 5
The project context mentions SES email notifications but notes "SES is not yet configured." How should notifications be handled?

A) Configure SES for email notifications when reports are ready
B) Skip notifications for now — users check the dashboard manually
C) Use SNS (simpler topic-based notifications) instead of SES
D) Other (please describe after [Answer]: tag below)

[Answer]: 
B
---

## Question 6
The CDK stack architecture — should it follow the SportX multi-stack pattern (CoreStack → HostingStack → ApiStack) or use a single stack?

A) Single stack — simpler for this project, all resources in one BackendStack
B) Multi-stack like SportX — separate stacks for core resources, hosting (Amplify), and API layer
C) Two stacks — one for backend infrastructure (S3, DynamoDB, Lambdas, Step Functions) and one for hosting (Amplify)
D) Other (please describe after [Answer]: tag below)

[Answer]: 
B
---

## Question 7
The Burmese (my-MM) Whisper fallback is described as a STUB. How should unsupported languages be handled?

A) Implement Whisper fallback on a SageMaker endpoint for Burmese
B) Keep the stub — log a warning and skip Burmese transcription for now
C) Use only AWS Transcribe supported languages and reject unsupported ones with a clear error
D) Other (please describe after [Answer]: tag below)

[Answer]: 
have a whisper fallback
---

## Question 8: Security Extensions
Should security extension rules be enforced for this project?

A) Yes — enforce all SECURITY rules as blocking constraints (recommended for production-grade applications)
B) No — skip all SECURITY rules (suitable for PoCs, prototypes, and experimental projects)
C) Other (please describe after [Answer]: tag below)

[Answer]: 
A
---

## Question 9: Property-Based Testing Extension
Should property-based testing (PBT) rules be enforced for this project?

A) Yes — enforce all PBT rules as blocking constraints (recommended for projects with business logic, data transformations, serialization, or stateful components)
B) Partial — enforce PBT rules only for pure functions and serialization round-trips (suitable for projects with limited algorithmic complexity)
C) No — skip all PBT rules (suitable for simple CRUD applications, UI-only projects, or thin integration layers with no significant business logic)
D) Other (please describe after [Answer]: tag below)

[Answer]: 
A