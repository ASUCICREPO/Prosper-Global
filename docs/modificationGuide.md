# Project Modification Guide

This guide is for developers who want to extend, customize, or modify ACoRN.

---

## Introduction

This document provides guidance on how to modify and extend ACoRN. Whether you want to add new features, change existing behavior, or customize the application for your needs, this guide will help you understand the codebase and make changes effectively. Read the [Architecture Deep Dive](./architectureDeepDive.md) first: it explains why most of the code is shaped the way it is, and the code carries `Decision:` comments for the same reason.

---

## Table of Contents

- [Project Structure Overview](#project-structure-overview)
- [Frontend Modifications](#frontend-modifications)
- [Backend Modifications](#backend-modifications)
- [Adding New Features](#adding-new-features)
- [Changing AI/ML Models](#changing-aiml-models)
- [Database Modifications](#database-modifications)
- [Best Practices](#best-practices)

---

## Project Structure Overview

```
├── backend/
│   ├── bin/backend.ts               # CDK app entry point (four stacks)
│   ├── lib/
│   │   ├── core-stack.ts            # storage + auth
│   │   ├── hosting-stack.ts         # S3 + CloudFront site
│   │   ├── api-stack.ts             # Lambdas, IAM, state machine, API
│   │   ├── whisper-stack.ts         # SageMaker Whisper endpoint
│   │   └── constructs/              # storage, auth, api, pipeline
│   ├── lambda/                      # one folder per Lambda (Python 3.13)
│   │   └── _common/python/          # shared layer: common.py, figures.py
│   ├── scripts/                     # deploy-frontend.sh, upload-whisper-model.sh
│   └── test/                        # pytest files and backend.test.ts (CDK)
├── frontend/
│   ├── app/                         # Next.js pages
│   ├── components/                  # UI by area: auth, layout, programs, recordings, reports, upload, ui
│   ├── hooks/, contexts/, lib/      # data hooks, auth, API client and services
│   └── types/index.ts               # shared types
└── docs/                            # Documentation
```

---

## Frontend Modifications

The frontend is a static export (`output: 'export'` in `frontend/next.config.ts`). Pages cannot have dynamic path segments or server code; IDs are passed in the query string (see `frontend/lib/routes.ts`).

### Changing the UI Theme

**Location**: `frontend/app/globals.css`

Colors are CSS variables (for example `--primary: #0e6b58`, `--brand-dark`, `--brand-soft`) mapped to Tailwind tokens in the `@theme inline` block. Change the variables to re-brand the app. The logo is `frontend/public/acorn-logo.svg`, rendered by `frontend/components/layout/logo.tsx`. Tailwind is version 4 (configured through CSS and `postcss.config.mjs`).

### Adding New Pages

**Location**: `frontend/app/`

1. Create a new directory for your page
2. Add a `page.tsx` file. Because of the static export, a page that needs an ID reads it from the query string (follow `app/programs/view/page.tsx` and `components/layout/query-page.tsx`).
3. Add a route helper to `frontend/lib/routes.ts` and a link in `NAV_ITEMS` in `frontend/components/layout/navbar.tsx` if it belongs in the top bar.

### Modifying Components

**Location**: `frontend/components/`

- `upload/upload-form.tsx` is the upload flow (queue, program and location tags, batch id).
- `programs/` and `recordings/` hold the program page, status badges and the transcript view.
- `reports/` holds the report generator panel, version table and the viewer (the report is shown in a sandboxed iframe; keep scripts disabled).
- `ui/` holds small shared primitives.
- Data goes through `lib/api-client.ts` (adds the Cognito token, timeout and safe retries) and the services in `lib/services/`. Polling intervals are in `lib/constants/pipeline.ts`.
- Languages offered at upload are `SUPPORTED_LANGUAGES` in `lib/constants/pipeline.ts`.

The frontend has no unit tests yet. Run `npm run dev` and `npm run lint` from `frontend/` while developing.

---

## Backend Modifications

### Adding New Lambda Functions

**Location**: `backend/lambda/`

1. Create a folder with a `handler.py` that defines `lambda_handler(event, context)`. Import shared helpers with `from common import ...` (logging, CORS responses, S3 and DynamoDB helpers, Claude calls).
2. In `backend/lib/api-stack.ts`, create a `lambda.Function` like the others (runtime `PYTHON_3_13`, the `commonLayer`, `environment: commonEnv`), and give it a least-privilege role by adding only the S3 prefixes, tables and services it needs with `addToRolePolicy`. Add a cdk-nag suppression with a reason where a wildcard is unavoidable.
3. Add tests under `backend/test/`.

**Example**:
```python
# backend/lambda/my-function/handler.py
from common import log_info


def lambda_handler(event, context):
    log_info('My function invoked', event_keys=list(event.keys()))
    return {'status': 'ok'}
```

### Modifying the CDK Stack

**Location**: `backend/lib/`

- Storage, retention rules and the DynamoDB tables: `lib/constructs/storage-construct.ts`.
- Cognito: `lib/constructs/auth-construct.ts` (password policy, invitation email; MFA is switched on here).
- Pipeline steps, retries and the failure path: `lib/constructs/pipeline-construct.ts`.
- API routes and throttling: `lib/constructs/api-construct.ts`.
- Lambda timeouts, memory, IAM and the Claude model: `lib/api-stack.ts`.
- Whisper instance type, scaling and image: `lib/whisper-stack.ts`.

Cross-stack values travel as CloudFormation exports from the Core stack. If you add a value another stack needs, export it in `core-stack.ts` and import it with `Fn.importValue`. After changes run `npx cdk synth` from `backend/`; cdk-nag may report findings that you must fix or suppress with a reason.

### Adding New API Endpoints

1. Add the logic to the Lambda that fits (`upload-validator`, `program-manager` or `report-generator`) and route on `event['resource']` and `httpMethod` as those handlers do.
2. Add the resource and method in `lib/constructs/api-construct.ts` with `cognitoAuth`.
3. Add a typed call to `frontend/lib/services/` and update the [API Documentation](./APIDoc.md). Update `backend/test/backend.test.ts` if route expectations change.

---

## Adding New Features

### Feature: A new pipeline step (example: send the email notification)

The `notifier` Lambda is a placeholder that runs as the last step and only logs.

**Files to modify**:
- `backend/lambda/notifier/handler.py`
- `backend/lib/api-stack.ts` (IAM for `notifierFn`)

**Steps**:
1. Implement the email in `notifier/handler.py` (the file's TODO mentions a verified SES sender identity and an `SES_FROM_EMAIL` setting).
2. Add `ses:SendEmail` to `notifierFn` in `api-stack.ts`, scoped to the verified identity, and set the environment variable.
3. The step receives the output of `report-generator` (`assessmentId`, `programId`, `reportId`, ...). For a batch, `reportId` is set only for the recording that completed the batch.

### Feature: A new language

**Files to modify**:
- `backend/lambda/transcribe-starter/handler.py` (`SUPPORTED_LANGUAGES`: codes passed to Transcribe)
- `backend/lambda/translator/handler.py` (`AWS_TRANSLATE_LANGS` for Amazon Translate; `LANGUAGE_NAMES` for the Claude prompt)
- `backend/lambda/transcribe-handler/whisper.py` (`LANGUAGES`: Whisper code to pipeline code)
- `frontend/lib/constants/pipeline.ts` (`SupportedLanguage` and `SUPPORTED_LANGUAGES`)

**Steps**:
1. Add the Transcribe language code to the four places above (a language missing from `AWS_TRANSLATE_LANGS` is translated by Claude).
2. Test with real recordings and look at the quality-gate thresholds (`transcribe-handler/quality.py`). They were set from a small test set.

### Feature: Other need categories or demographic fields

**Files to modify**:
- `backend/lambda/extractor/handler.py` (`CATEGORIES`, the three prompts)
- `backend/lambda/report-generator/writer.py` (`SECTORS`, schemas), `render.py` and the report `DEMOGRAPHIC_KEYS` in `handler.py`

Keep these lists in step: the extractor writes `livelihood` while the report writer's sector list uses `livelihoods`. Existing `extracted.json` files are not rewritten, so older recordings keep the old categories.

---

## Changing AI/ML Models

### Switching Bedrock Models

**Location**: `backend/lib/api-stack.ts`

`claudeModelId` (default `us.anthropic.claude-sonnet-4-6`) is passed to the four functions that call Claude as `CLAUDE_MODEL_ID`. The IAM policy is built from `bedrockRegions` and the model name in `claudeModelArns`, plus the inference-profile ARN. To change the model:

1. Enable the new model in the Bedrock console.
2. Change `claudeModelId`, and update `bedrockRegions` and the foundation-model ARN pattern in `claudeModelArns` to match the model and its inference profile. This is the single source of truth — every function that calls Claude reads it from the `CLAUDE_MODEL_ID` environment variable.
3. If a model rejects a parameter, adjust `converse_text` in `common.py`, which is the single place that calls the Converse API.

Other model settings: `BEDROCK_CONFIG` in `common.py` (retries, read timeout) and the per-call `max_tokens` constants at the top of each handler.

### Changing the speech and translation services

- Whisper: instance type, scaling and the image tag are constants in `backend/lib/whisper-stack.ts`. The model is uploaded by `backend/scripts/upload-whisper-model.sh` (`WHISPER_REVISION` overrides the pinned revision).
- Thresholds that decide when a transcript is unreliable: `backend/lambda/transcribe-handler/quality.py` (`MIN_WORD_CONFIDENCE`, `MIN_LANGUAGE_SCORE`, `MIN_WORDS`, `MIN_WHISPER_LOGPROB`, repetition limits).
- Whisper wait limit: `WHISPER_DEADLINE_S` in `transcribe-handler/handler.py`.

### Modifying Prompts

**Location**: the prompt text sits next to the code that uses it.

| Prompt | File |
|--------|------|
| Translation (Claude) | `lambda/translator/handler.py` (inside `_translate_with_claude`) |
| PII check (`CLAUDE_PROMPT`) | `lambda/redactor/handler.py` |
| Interview location (`PROMPT`) | `lambda/redactor/location.py` |
| Summary, needs, merge (`OVERVIEW_PROMPT`, `NEEDS_PROMPT`, `MERGE_PROMPT`) | `lambda/extractor/handler.py` |
| Figure rules and checking (`NUMBER_RULE`, `CHECK_PROMPT`) | `lambda/_common/python/figures.py` |
| Report writing (location, merge, report, themes, focus tasks) | `lambda/report-generator/writer.py` |
| What a "Focus on..." request asks for (`PLAN_PROMPT`) | `lambda/report-generator/request_plan.py` |

Rules to keep when editing: text from interviews and from users goes inside tags and the prompt says it is data, not instructions; Claude is asked for JSON and the code validates and cleans every field (`clean_*` functions) rather than trusting it; numbers come from code. Report layout and charts are in `report-generator/render.py` (output is HTML-escaped with `html.escape`; keep it that way).

---

## Database Modifications

### Adding New Tables

**Location**: `backend/lib/constructs/storage-construct.ts`

1. Add a `dynamodb.TableV2` (on-demand billing, point-in-time recovery, `RemovalPolicy.RETAIN` like the others).
2. Export its name and ARN as `CfnOutput`s in `core-stack.ts`.
3. Import them in `api-stack.ts` with `Fn.importValue`, add the name to `commonEnv`, and grant each function only the actions it needs.
4. Update the tests in `backend/test/backend.test.ts`, which count the tables.

### Modifying Schema

DynamoDB items are schema-less, so adding an attribute is a code change only. Keep these in mind:

- **Recordings** (the `AssessmentsTable`; the name is historical): key `assessmentId`, index `byProgram`. `common.recording_view` in `_common/python/common.py` is the one place that maps an item to the API shape. Add new fields there and in `frontend/types/index.ts`.
- **Programs table**: key `programId` + `sk`, where `sk` is `PROGRAM`, `REPORT#<reportId>` or `BATCH#<batchId>`. The `PROGRAM` item also holds `reportVersion#<scopeKey>` counters and a `locations` set.
- **Token map**: `tokenId` = `<recordingId>-<n>`. Nothing reads it back today.
- To add an index, edit the table definition (`globalSecondaryIndexes`) and add the index ARN to the IAM statements that query it.
- Status values and their order are in `common.py` (`STAGE_NAMES`, `STATUS_TO_STAGE_INDEX`) and mirrored in `frontend/lib/constants/pipeline.ts`.

---

## Best Practices

1. **Test locally before deploying** - run the tests, and `npx cdk synth` to validate infrastructure changes
2. **Use environment variables** - Don't hardcode sensitive values or account identifiers
3. **Follow existing patterns** - handlers keep module-level AWS clients and take the client or table as an argument to shared helpers, so tests can replace them
4. **Keep least privilege** - one IAM role per function limited to the prefixes it needs; never give the report path access to un-redacted data
5. **Update documentation** - Keep docs in sync with code changes, in particular [API Documentation](./APIDoc.md)
6. **Version control** - Make small, focused commits

---

## Testing Your Changes

### Local Testing

```bash
# Frontend
cd frontend
npm run dev

# Backend: Python unit tests (169 tests) and CDK tests (18 tests)
cd backend
python -m pytest
npx jest

# Backend (synthesize CDK)
npx cdk synth
```

The Python tests load the handler files directly (they add `backend/lambda/_common/python` and the handler folder to the import path). The frontend has no unit tests yet.

### Deployment Testing

```bash
cd backend
npx cdk deploy AcornApiStack --exclusively -c siteUrl=<your-site-url>
```

If you deploy `AcornApiStack` or `AcornCoreStack` on its own, pass the same `siteUrl` context you normally use, or the CORS allow-list is rebuilt without it. Use `--hotswap` only on a development account.

---

## Conclusion

This project is designed to be extensible. We encourage developers to modify and improve the system to better serve their needs. If you create useful extensions, consider contributing back to the project.

For questions or support, please open an issue in the project's GitHub repository.
