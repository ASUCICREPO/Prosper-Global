# ACoRN Pipeline — Execution Plan

## Analysis Summary

- **Project Type**: Brownfield (scaffold only — effectively greenfield)
- **Risk Level**: Medium — multi-stack CDK, multiple AWS services, but stubbed Lambdas reduce risk
- **Rollback**: Easy — CDK destroy removes everything cleanly

## Change Impact Assessment
- **User-facing changes**: Yes — new frontend dashboard, authentication
- **Structural changes**: Yes — 3 new CDK stacks, 10 Lambdas, Step Functions
- **Data model changes**: Yes — DynamoDB tables, S3 prefixes
- **API changes**: Yes — new API Gateway endpoints
- **NFR impact**: Yes — encryption, IAM, logging, security headers

## Units of Work

The implementation is divided into 3 units to be built sequentially:

### Unit 1: Backend Infrastructure (CDK Stacks + Stubbed Lambdas)
- AcornCoreStack: S3, DynamoDB, KMS, Cognito
- AcornApiStack: 10 Lambda stubs (Python 3.12), Step Functions, API Gateway, IAM
- AcornHostingStack: Amplify app
- bin/backend.ts: Multi-stack entry point with env config
- package.json: Add cdk-nag dependency

### Unit 2: Deployment Pipeline
- deploy.sh: CodeBuild-based deployment (SportX pattern)
- destroy.sh: Full teardown script
- buildspec.yml: Remote build and deploy
- Fix local CDK: account/region via CDK_DEFAULT_ACCOUNT/CDK_DEFAULT_REGION

### Unit 3: Frontend Dashboard
- Downgrade Next.js 16 → 15 (latest Amplify-compatible)
- Authentication: Cognito sign-in/sign-up with Amplify Auth
- Upload form: File picker, language selector, metadata
- Pipeline status: Real-time status tracking per upload
- Reports: View HTML reports, download
- Responsive: Tailwind CSS, mobile-first

## Workflow Visualization

```
Phase              Stage                    Status
─────              ─────                    ──────
INCEPTION          Workspace Detection      ✅ DONE
                   Reverse Engineering      ⏭️ SKIPPED (scaffold only)
                   Requirements Analysis    ✅ DONE
                   User Stories             ⏭️ SKIPPED (user request)
                   Workflow Planning        ✅ DONE
                   Application Design       ⏭️ SKIP (architecture in requirements)
                   Units Generation         ⏭️ SKIP (3 units defined above)

CONSTRUCTION       Functional Design        ⏭️ SKIP (covered in requirements)
                   NFR Requirements         ⏭️ SKIP (covered in requirements)
                   NFR Design               ⏭️ SKIP (standard serverless patterns)
                   Infrastructure Design    ⏭️ SKIP (CDK multi-stack decided)
                   Code Generation          🔨 EXECUTE (Unit 1 → Unit 2 → Unit 3)
                   Build and Test           🔨 EXECUTE

OPERATIONS         Operations               📋 PLACEHOLDER
```

## Phases to Execute

### 🔵 INCEPTION PHASE
- [x] Workspace Detection (COMPLETED)
- [x] Reverse Engineering (SKIPPED — scaffold only)
- [x] Requirements Analysis (COMPLETED)
- [x] User Stories (SKIPPED — user requested)
- [x] Workflow Planning (COMPLETED)
- [x] Application Design — SKIP
  - **Rationale**: Requirements doc defines multi-stack architecture, all components, and API contracts
- [x] Units Generation — SKIP
  - **Rationale**: 3 clear units defined in this execution plan (Backend, Deployment, Frontend)

### 🟢 CONSTRUCTION PHASE
- [x] Functional Design — SKIP (per-unit)
  - **Rationale**: Requirements FR-01 through FR-07 cover functional design. Stubs don't need detailed business logic design.
- [x] NFR Requirements — SKIP (per-unit)
  - **Rationale**: NFR-01 through NFR-06 already defined in requirements. Security and PBT extensions loaded.
- [x] NFR Design — SKIP (per-unit)
  - **Rationale**: Standard serverless patterns (KMS encryption, IAM least-privilege, structured logging) — no novel NFR patterns needed.
- [x] Infrastructure Design — SKIP (per-unit)
  - **Rationale**: CDK multi-stack architecture decided. AWS resources enumerated in requirements. SportX provides reference patterns.
- [ ] **Code Generation — EXECUTE** (Unit 1 → Unit 2 → Unit 3)
  - **Rationale**: Core implementation work. Each unit gets a plan + generation cycle.
- [ ] **Build and Test — EXECUTE**
  - **Rationale**: Build all units, run CDK synth, verify deployment

## Success Criteria
- `cd backend && npm run build` succeeds (TypeScript compilation)
- `cd backend && cdk synth` passes clean (including cdk-nag)
- `cd backend && cdk deploy --all` creates all 3 stacks
- `./deploy.sh` creates CodeBuild project and deploys via buildspec
- `cd frontend && npm run build` succeeds
- All 10 Lambda stubs are deployed and invocable
- Step Functions state machine is created
- Cognito User Pool is created and usable
- Frontend dashboard is accessible via Amplify URL
