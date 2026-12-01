# Architecture Deep Dive

This document provides a detailed explanation of the ACoRN architecture.

---

## Architecture Diagram

![Architecture Diagram](./media/architecture.png)

The sections below describe the system as it is built in `backend/` and `frontend/`.

---

## Architecture Flow

The following describes the step-by-step flow of how the system processes requests. One interview recording is one **recording**; recordings belong to a **program**; recordings uploaded together form a **batch**.

### 1. User Interaction
A field officer who has been invited by an administrator signs in to the web app with an email address and password (Amazon Cognito). The officer picks a program name (a new name creates the program), adds audio files recorded offline, optionally sets a location, language and per-file interview date, and presses Upload. Later, program staff open the same app to follow processing, read anonymized transcripts, and open or generate reports.

### 2. Request Processing
For each file the browser calls `POST /upload`. The `upload-validator` Lambda validates the request, creates (or finds) the program, writes a recording item with status `uploaded`, and returns a presigned S3 `PUT` URL (valid one hour) for `raw/<recordingId>/<fileName>`. The browser uploads the audio directly to S3, then calls `POST /pipeline/start`, which checks the object arrived and starts one Step Functions execution named after the recording (so a retried request never starts a second run). When all files of the upload are sent, the browser calls `POST /programs/{programId}/batches/{batchId}/complete` with the number of recordings it started.

### 3. Speech to Text
The Step Functions state machine (4-hour limit) runs these steps for each recording:

1. `transcribe-starter` starts an Amazon Transcribe job with speaker labels. If the uploader chose one of the supported languages (French, Spanish, Swahili, Arabic, Burmese) it is passed to Transcribe; otherwise Transcribe identifies the language.
2. The state machine waits 15 seconds and calls `transcribe-handler` until the job is done (no Lambda sits idle waiting).
3. `transcribe-handler` applies a quality gate (`quality.py`). The transcript is refused when the average word confidence is below 0.5, the detected language score is below 0.5, there are fewer than five words, or no speech is found.
4. If Transcribe fails or its confidence is very low, the recording is sent to the backup engine: WhisperX on a SageMaker asynchronous endpoint (`AcornWhisperStack`). Whisper output is checked too: low average log-probability, looping or repeated text, and text that mixes several writing systems are all rejected. Speaker labels are borrowed from the Transcribe result, because who spoke when does not depend on understanding the words.
5. If both engines are unreliable, or Whisper is not deployed, the recording stops with a plain reason that the recording page shows ("The speech could not be transcribed: ... The recording is not used in reports"). It never reaches the notes or a report. Silence ("no speech was found") stops immediately without trying Whisper.

### 4. Translation, Anonymization and Needs Extraction
1. `translator` converts the transcript to English with Amazon Translate (French, Spanish, Swahili, Arabic). Languages Translate is not used for (for example Burmese) go to Claude, and Claude is also the fallback if Translate fails. English transcripts are copied unchanged.
2. `redactor` first reads the **original-language** transcript to detect where the interview took place (`location.py`). A location is kept only if Claude quotes words from the transcript that contain the place name; it is saved as "Town, Region, Country". The redactor then removes personal details with four methods whose results are merged: regular expressions, Comprehend PII detection, Comprehend entity detection, and Claude (indirect identifiers such as a job title that singles out one person). Claude says *what* to redact and quotes the text with its line; code finds *where*, so tokens never replace the wrong words. If the words are not on that line, code searches the rest of that part of the transcript (the approach used in the Tucson PD project). Each removed span becomes a token such as `[PII-PERSON-3]`. The original text of every token is stored in the PII token-map table (KMS encrypted). The redacted English text is written to `clean/<id>/redacted.txt`. If a check could not run (for example Comprehend failed), the other checks still run and the recording continues; the check's name is saved on the recording (`redactionChecksFailed`). Anything Claude named that cannot be found in the text is skipped, not guessed at, and counted (`redactionSkipped`).
3. `extractor` reads only the redacted text. Claude lists the needs of each ~10-minute segment (up to four requests in parallel), then merges duplicates, and one request over the whole transcript produces the summary, demographics, urgent issues, recommendations and key quotes. Quotes that are not word for word in the transcript are blanked. `figures.py` then checks every sentence containing a number against the passages where that number is spoken and corrects misread units. The result is saved as `clean/<id>/extracted.json` and the recording status becomes `extracted`.

### 5. Response Generation
The `report-generator` Lambda is called at the end of each run. It counts the recording as finished in its batch (in DynamoDB, so it works with the browser closed). The last recording of a batch (processed or failed) claims the batch and creates one new All-scope report version. Reports can also be generated from the site, filtered by location and upload date and with an optional "Focus on..." request. Generation is asynchronous:

1. The Lambda creates the version with status `generating` and invokes itself to build it (API Gateway allows only 29 seconds; the build can take minutes within a 15-minute limit).
2. Plan: if a focus was typed, a small Claude request classifies it as *only* certain topics, *all needs with emphasis* on some, or *all needs*, and names parts that cannot be followed (for example several programs, other languages, outside information). These are listed in the report.
3. Map: for each location, interviews are split into groups that fit one request (about 200,000 characters of text) and Claude summarizes each group from the redacted transcripts and the per-recording notes. Merge: a location with several groups gets its summaries merged. Write: Claude writes the report from the location summaries plus statistics computed by code (it never counts anything itself).
4. Verification in code: every quote must appear in a cited interview, every citation must be one of the selected recordings, and every sentence with a figure is checked again against the interviews.
5. `render.py` builds one self-contained HTML page with an executive summary, background and method table, bar charts, findings, location differences, conclusion, recommendations, an annex listing the recordings (cited as R1, R2... with no internal IDs), an optional themes table counted by code, and a "Figures to check before sharing" list for sentences whose figures could not be found in any interview. If Claude is unavailable the version is still produced from the figures alone, with a note saying so. The HTML is stored at `reports/<programId>/<reportId>.html`.
6. The first All-scope report that includes a recording moves it to status `reported`. A Markdown copy for editing is produced on request by converting the stored HTML (`html_to_md.py`).

The last pipeline step, `notifier`, is a placeholder: no email is sent.

### Pipeline stages and data

| Step (Lambda) | Reads | Writes | Recording status after |
| --- | --- | --- | --- |
| `upload-validator` | request | `raw/<id>/<file>` (via presigned URL), recording and program items | `uploaded` |
| `transcribe-starter` | `raw/` | Transcribe job output `work/<id>/transcript.json` | `transcribing` |
| `transcribe-handler` | `work/<id>/transcript.json`, Whisper output | `work/<id>/processed-transcript.txt`, `work/whisper/input/`, engine and confidence | `transcribed` |
| `translator` | `work/<id>/processed-transcript.txt` | `work/<id>/translated.txt` | `translated` |
| `redactor` | `work/<id>/translated.txt`, `work/<id>/processed-transcript.txt` | `clean/<id>/redacted.txt`, token map, detected location, redaction counts | `redacted` |
| `extractor` | `clean/<id>/redacted.txt` | `clean/<id>/extracted.json` | `extracted` |
| `report-generator` | `clean/<id>/redacted.txt`, `clean/<id>/extracted.json` | `reports/<programId>/<reportId>.html`, report and batch items | `reported` |
| `notifier` | pipeline output | nothing (placeholder) | unchanged |

A failure in any step (after three retries with backoff) marks the recording `failed`, records where it stopped, counts it as finished in its batch so the batch report is not left waiting, and ends the run.

---

## Cloud Services / Technology Stack

### Frontend
- **Next.js 15 (React 19)**: the web application, built as a static export (`output: 'export'`) so it can be served from S3 and CloudFront with no server.
  - App Router for page routing. Resource IDs travel in the query string (for example `/programs/view/?id=...`) because a static export cannot have dynamic path segments.
  - Tailwind CSS 4, Radix UI Slot, lucide-react icons and sonner toasts.
  - AWS Amplify JS libraries (`aws-amplify`, `@aws-amplify/ui-react`) are used only for Cognito sign-in in the browser; the site is not hosted on Amplify. The `Authenticator` component has sign-up hidden.
  - `lib/api-client.ts` sends the Cognito ID token in the `Authorization` header, with a 30-second timeout and retries only for requests that are safe to repeat.

### Backend Infrastructure
- **AWS CDK**: Infrastructure as Code for deploying AWS resources
  - Defines all cloud infrastructure in TypeScript
  - Enables reproducible deployments
  - Every stack is checked with cdk-nag (AWS Solutions rules); intentional exceptions are suppressed in code with a reason.

- **Amazon API Gateway**: a REST API (stage `prod`) that is the single entry point for the web app.
  - A Cognito user pool authorizer is on every route; only CORS preflight (`OPTIONS`) is open.
  - Throttling of 50 requests per second with a burst of 100, access logs (kept 90 days) and X-Ray tracing.
  - CORS allows only the configured site origins and `http://localhost:3000`. Gateway 4xx and 5xx errors also carry CORS headers so the browser shows the real status.

- **AWS Lambda** (Python 3.13, one shared layer `_common` with logging, CORS, S3/DynamoDB and Bedrock helpers):

  | Function | Purpose | Timeout |
  | --- | --- | --- |
  | `upload-validator` | Presigned upload URL, pipeline start (idempotent), recording status | 30 s |
  | `program-manager` | List programs, program detail, redacted transcript, per-recording analysis | 29 s |
  | `transcribe-starter` | Start the Transcribe job | 30 s |
  | `transcribe-handler` | Poll Transcribe, quality gate, Whisper backup, store the transcript | 5 min |
  | `translator` | Translate to English | 15 min |
  | `redactor` | Anonymize, detect the location, fill the token map | 15 min |
  | `extractor` | Extract needs, figures check | 15 min |
  | `report-generator` | Batch counting, report versions, build and serve reports | 15 min |
  | `notifier` | Placeholder for the SES summary email (logs only) | 30 s |
  | `evaluator` | Placeholder for the WER / PII-recall harness (not in the pipeline) | 5 min |

- **AWS Step Functions**: one standard execution per recording (name = recording ID). Each step retries three times (1 s, doubling) on task or Lambda service errors; transcription is polled through a 15-second `Wait` state. X-Ray tracing is on.

### AI/ML Services
- **Amazon Bedrock**: Claude, called with the Converse API from the translator, redactor, extractor and report generator.
  - Model: the cross-region inference profile `us.anthropic.claude-sonnet-4-6`, set once in `backend/lib/api-stack.ts` and passed to each function as `CLAUDE_MODEL_ID`. IAM allows the profile and the foundation model in `us-east-1`, `us-east-2` and `us-west-2`.
  - Calls use adaptive retries (up to 8 attempts) and a 300-second read timeout. A malformed reply is retried once; a reply cut off at the token limit is retried once with twice the room.
  - Interview text and the "focus" request are wrapped in tags and the prompts say they are data, never instructions.

- **Amazon Transcribe**: primary speech to text, with speaker labels (up to 10) and automatic language identification when no language is chosen.

- **WhisperX on Amazon SageMaker**: backup speech to text (see below).

- **Amazon Translate**: translation of French, Spanish, Swahili and Arabic transcripts to English.

- **Amazon Comprehend**: PII detection and entity detection on the English transcript, as two of the four redaction methods.

### Data Storage
- **Amazon S3**: object storage. The data bucket is versioned, blocks public access, enforces SSL, uses S3-managed encryption, and is retained if the stack is deleted. Server access logs go to a separate access-logs bucket (90-day expiry).
  - One data bucket with prefixes:

    | Prefix | Contents | Expires |
    | --- | --- | --- |
    | `raw/` | Original audio | 90 days |
    | `work/` | Transcribe output, processed transcript, translation, Whisper input and output | 90 days |
    | `clean/` | Redacted English transcripts and analysis notes (`extracted.json`) | kept |
    | `reports/` | Report HTML, one object per version | kept |
    | `models/` | Whisper model files (uploaded once by script) | kept |

  - Because the bucket is versioned, expired objects' older versions are purged one day later, otherwise personal information would survive behind a delete marker.
  - A third bucket (private, behind CloudFront) holds the website files.

- **Amazon DynamoDB** (on-demand billing, point-in-time recovery on, all tables retained):
  - **Assessments table** (`assessmentId`): one item per recording (name kept from an earlier version of the product; the UI says "recording"). Index `byProgram` (`programId`, `createdAt`) lists a program's recordings.
  - **Programs table** (`programId`, `sk`): one table holds a program (`sk = PROGRAM`, including the version counters per report scope and the known locations), its report versions (`sk = REPORT#<reportId>`), and upload batch counters (`sk = BATCH#<batchId>`).
  - **Token-map table** (`tokenId` = `<recordingId>-<n>`): the original text behind each redaction token, encrypted with a customer-managed KMS key with rotation on. Nothing in the current code reads it back. Each item expires 90 days after redaction (DynamoDB TTL on `expiresAt`).

### Additional Services
- **Amazon Cognito**: a user pool with admin-created accounts only (email sign-in, strong password policy, temporary passwords valid 7 days) and an identity pool.
- **AWS KMS**: one customer-managed key, used only for the token-map table.
- **Amazon CloudFront**: serves the static site from a private S3 bucket through Origin Access Control, redirects to HTTPS, and applies the managed security-headers policy.
- **Amazon CloudWatch**: Lambda logs, API access logs, and the alarm that wakes the Whisper endpoint.
- **AWS CodeBuild** (optional): `deploy.sh` runs the deployment remotely with `buildspec.yml`.

---

## Infrastructure as Code

This project uses **AWS CDK (Cloud Development Kit)** to define and deploy infrastructure.

### CDK Stack Structure

```
backend/
├── bin/
│   └── backend.ts              # CDK app entry point: instantiates the four stacks
├── lib/
│   ├── core-stack.ts           # AcornCoreStack: storage and auth
│   ├── hosting-stack.ts        # AcornHostingStack: S3 + CloudFront website
│   ├── api-stack.ts            # AcornApiStack: Lambdas, Step Functions, API Gateway
│   ├── whisper-stack.ts        # AcornWhisperStack: SageMaker endpoint (optional)
│   └── constructs/
│       ├── storage-construct.ts   # buckets, tables, KMS key
│       ├── auth-construct.ts      # Cognito
│       ├── pipeline-construct.ts  # Step Functions state machine
│       └── api-construct.ts       # API Gateway routes and authorizer
└── lambda/
    └── ...                     # one folder per function, plus _common (layer)
```

### Key CDK Constructs

Stacks pass values through CloudFormation exports (`<CoreStackName>-DataBucketName` and so on), so each can be deployed on its own. Order: Core, then Hosting, then Api. The Whisper stack depends only on Core.

1. **AcornCoreStack**: the data and access-logs buckets, the three DynamoDB tables, the KMS key, the Cognito user pool, client and identity pool. It holds all data, so its resources are retained on deletion.
2. **AcornHostingStack**: the private site bucket, the CloudFront distribution and a small CloudFront Function that maps `/path/` to `/path/index.html`.
3. **AcornApiStack**: the ten Lambda functions with per-function IAM, the `PipelineConstruct` state machine and the `ApiConstruct` REST API.
4. **AcornWhisperStack**: an optional second speech-to-text engine. The pipeline works without it: affected recordings simply stop with a reason.

### Deployment Automation

`deploy.sh` is the one-command deployment. It bootstraps CDK if needed (from `backend/scripts/cdk-bootstrap-template.yaml`), packages the last commit and uploads it to a private S3 bucket, creates a CodeBuild project with a least-privilege role (it can only assume the CDK bootstrap roles, read stack outputs, publish the website and copy the Whisper model), runs the build, and invites the first user. `buildspec.yml` installs the CDK CLI, builds and tests the backend (`npm run build`, `npm test`, Python tests), deploys the Core, Hosting and Api stacks with the CloudFront `siteUrl`, publishes the website to S3 + CloudFront with `backend/scripts/deploy-frontend.sh`, and deploys the Whisper stack only when it is turned on. See the [Deployment Guide](./deploymentGuide.md).

---

## Security Considerations

- **Authentication**: Amazon Cognito. There is no self sign-up; an administrator invites each user, who gets a temporary password and must choose a new one on first sign-in. The API requires the Cognito ID token on every route.
- **Authorization**: every signed-in user has the same rights, and every signed-in user can see every program, recording transcript and report. There are no roles or per-program permissions. The uploader's name and email come from the verified token, never from the request body, and are stored on each recording together with the source IP and user agent. Each Lambda has its own IAM role limited to the S3 prefixes, tables and services it uses:

  | Function | S3 access |
  | --- | --- |
  | `upload-validator` | `raw/*`, `work/*` read and write |
  | `transcribe-starter` | read `raw/*`, read and write `work/*` |
  | `transcribe-handler` | read and write `raw/*`, `work/*` |
  | `translator` | read and write `work/*` |
  | `redactor` | read and write `work/*`, `clean/*`; token-map table and KMS key |
  | `extractor` | read `clean/*`, write `clean/*/extracted.json` |
  | `report-generator` | read `clean/*/redacted.txt` and `clean/*/extracted.json`, read and write `reports/*` |
  | `program-manager` | read `clean/*` only |
  | `notifier`, `evaluator` | none |

  Only the redactor can reach the original text of the PII token map, and no function reads it back today. The extractor, report generator and program manager read only anonymized files in `clean/`.
- **Data Encryption**: all traffic uses TLS (the data bucket enforces SSL). The data bucket uses S3-managed encryption (SSE-S3); the PII token-map table uses a customer-managed KMS key with rotation; other tables use the default DynamoDB encryption. Report HTML escapes every piece of model output, and the web app shows reports in a sandboxed iframe (`sandbox="allow-same-origin"`, scripts disabled).
- **Network Security**: Lambda, API Gateway and S3 are AWS-managed endpoints, with no VPC. Public access to every bucket is blocked; the site bucket is reachable only through CloudFront. The Whisper container runs with network isolation, so interview audio cannot leave it, and loads its model from our own bucket. A WAF is not attached (suppressed in cdk-nag with a reason). CloudTrail is not configured by the CDK.
- **Retention**: original audio and un-redacted working files (`raw/`, `work/`) expire after 90 days. Redacted transcripts, analysis notes and reports are kept until deleted. Token-map items and CloudWatch logs are kept for 90 days. See [Data Retention](../README.md#data-retention).
- **Prompt injection**: interview text and the focus request are passed as tagged data. The focus request is first reduced to a classification and short topic names by code, quotes and citations are verified by code, and recording IDs are stripped from printed text.
- **Known gaps**: MFA is not enabled (accepted for the MVP, noted in code). The report page loads fonts from Google Fonts when opened. The identity-pool role still allows `s3:PutObject` to `raw/*`, although the web app uploads with presigned URLs.

---

## Scalability

The pipeline is serverless and scales with the number of uploads. Each recording is its own Step Functions execution; the limits are service quotas rather than servers.

- **Auto-scaling**: Lambda, Step Functions, API Gateway, Transcribe and DynamoDB (on-demand) scale automatically. The Whisper endpoint scales from 0 to 2 GPU instances (`ml.g4dn.xlarge`), tracking the request backlog (target 2 per instance, 5-minute cooldowns). Target tracking cannot scale out of zero, so a CloudWatch alarm on `HasBacklogWithoutCapacity` starts one instance when a request is waiting. The first recording after an idle period waits about 10 minutes for the GPU to start; a 90-minute limit applies before the recording is stopped.
- **Load Balancing**: none to manage. API Gateway and CloudFront are managed front doors; the Whisper endpoint handles one request per instance at a time.
- **Caching**: CloudFront caches the static site (hashed assets for a year, HTML revalidated on every request). There is no application cache. The web app polls recording status (5 seconds on a recording page, 10 seconds on lists).

How long inputs are bounded: Claude reads transcripts in pieces (6,000 characters for translation and redaction, 8,000 for needs extraction) and a report request never holds every interview, so cost and time grow linearly. Limits to know: reports use up to 150,000 characters of one transcript (the per-recording notes cover the rest), Whisper accepts audio up to 500 MB, and one batch can hold up to 500 recordings.

---

## Known Limitations

- Burmese (Myanmar) test audio could not be understood by either speech engine, so those recordings stop with a reason. Burmese is accepted in the language list and handled by Claude for translation, but it has not produced a successful end-to-end test.
- The quality-gate thresholds were set from a small November 2026 test set (13 understood and 3 not understood recordings in French, Spanish, Swahili, Arabic and Burmese). Re-tune `quality.py` with more data.
- Every signed-in user can see every program. MFA is not enabled.
- `notifier` (SES email) and `evaluator` (WER and PII-recall harness) are placeholders.
- Reports cover one program at a time.
- Whisper has a long cold start, and its speaker labels depend on the Transcribe result.
- There is no way to delete a recording or program from the app.
- The web app has no automated tests; the backend has Python tests and CDK tests.

---

## Architectural Decisions

This section documents key architectural decisions made during the project's development. Each decision includes the context, alternatives considered, and rationale for the chosen approach. Decision dates are the date this section was written (2026-11-28); the underlying choices were made earlier in the build.

### Decision 1: Step Functions with one Lambda per stage

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Each recording passes through transcription, translation, anonymization, extraction and reporting. Stages differ in duration, and a stage failing must be visible and recoverable without hiding the cause.

**Decision**:
One Step Functions execution per recording with a Lambda per stage. Transcription is polled with a `Wait` state. The execution is named after the recording ID.

**Alternatives Considered**:
1. **One large Lambda**: would hit the Lambda time limit on long recordings and gives no per-stage visibility.
2. **SQS between Lambdas**: more moving parts and no single execution history to inspect.

**Rationale**:
Each stage is independently retryable, the history shows where a run stopped, no Lambda sits idle during transcription, and a deterministic execution name makes starting a recording idempotent.

**Consequences**:
- **Positive**: clear failure points, safe retries, simple status mapping for the UI.
- **Negative**: a 4-hour limit per recording; state is passed through payloads and DynamoDB.

---

### Decision 2: One data bucket with prefixes and a 90-day expiry for un-redacted data

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Audio and transcripts contain personal information of vulnerable people, but redacted text and reports have to be kept.

**Decision**:
A single S3 data bucket separates data by prefix (`raw/`, `work/`, `clean/`, `reports/`, `models/`). `raw/` and `work/` expire after 90 days. IAM limits the needs-extraction and reporting steps to anonymized data.

**Alternatives Considered**:
1. **Separate sensitive and clean buckets**: stronger separation, but more resources and cross-bucket wiring for a pilot.
2. **Keep everything**: simplest, but retains personal data that is no longer needed.

**Rationale**:
Prefix-scoped IAM gives the same least-privilege effect with fewer resources, and a lifecycle rule enforces retention without code. Old versions of expired objects are purged after one day because the bucket is versioned.

**Consequences**:
- **Positive**: simple operations; retention is automatic.
- **Negative**: separation depends on IAM policies rather than bucket boundaries, so the prefix grants need care when changed.

---

### Decision 3: Transcribe first, WhisperX as a scale-to-zero backup, and a quality gate

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Speech-to-text engines always return something. Audio they did not understand came back as random words in the wrong language, and Claude then found "needs" in it.

**Decision**:
Amazon Transcribe handles every recording. A quality gate refuses unreliable transcripts. When Transcribe fails or is unsure, WhisperX on a SageMaker asynchronous endpoint is tried. If both are unreliable, the recording stops with a plain reason.

**Alternatives Considered**:
1. **Pass everything on**: fabricated needs reach reports.
2. **Whisper for everything**: GPU cost and a slow start for every recording.
3. **A real-time or always-on endpoint**: an idle GPU costs money every hour, and long recordings exceed the 60-second limit of normal endpoints.

**Rationale**:
Whisper is needed rarely, so an asynchronous endpoint that scales to zero fits. It lives in its own stack so a GPU shortage never blocks the API, runs with network isolation, and loads the model from our own bucket. Speaker labels come from Transcribe because Whisper's own speaker models would be internet downloads.

**Consequences**:
- **Positive**: low cost, audio never leaves AWS, wrong transcripts are stopped before analysis.
- **Negative**: about 10 minutes cold start; the thresholds come from a small test set; an extra setup step (model upload, GPU quota).

---

### Decision 4: Claude decides what to redact, code finds where

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Models cannot count characters. When Claude returned start and end positions, tokens replaced ordinary words and sometimes left the real identifier in place.

**Decision**:
Four detection methods are combined (rules, Comprehend PII, Comprehend entities, Claude). Claude returns the exact text and the line it is on; code locates the words. Tokens always replace whole words, never a speaker label. A name found anywhere is redacted everywhere. If the line is wrong, code searches the rest of that part of the transcript; text that still cannot be found is skipped and counted, never guessed at (as in Tucson PD).

**Alternatives Considered**:
1. **Claude returns positions**: unreliable.
2. **Comprehend only**: misses indirect identifiers such as a job title that points to one person.

**Rationale**:
A union of methods with deterministic placement gives the best recall and keeps the transcript readable.

**Consequences**:
- **Positive**: precise tokens, a record of what each check found.
- **Negative**: there is no human review step, so anything all four checks miss reaches the report; recall has not been measured because the evaluator is a placeholder.

---

### Decision 5: The location is read from the original-language transcript, with proof

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Place names are redacted from the transcript, so later steps had almost no locations to find. Translation also garbles place names.

**Decision**:
The redactor asks Claude for the place where the interview took place, using the original-language transcript, and keeps it only when the quoted words contain the name and appear in the transcript. Only "Town, Region, Country" is kept.

**Alternatives Considered**:
1. **Detect from the redacted text**: names are gone.
2. **Require the uploader to type it**: possible (and supported), but extra work for field officers.

**Rationale**:
A wrong location is worse than none, because a blank one can be filled in.

**Consequences**:
- **Positive**: locations without extra typing, with an evidence check.
- **Negative**: some recordings show "Unknown location".

---

### Decision 6: Extraction by segment, merge, and verified figures

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Asked for "the needs" of a whole interview, Claude gave 5 to 8 however long it was; a 50-minute group yielded 8 and three 5-minute interviews 21.

**Decision**:
Each ~10-minute segment gets an exhaustive pass. Claude identifies duplicates and code merges them. Summary, demographics and lists come from one request over the whole transcript. Every sentence with a figure is checked against the transcript and quotes must be verbatim.

**Alternatives Considered**:
1. **One request per interview**: detail does not scale with length.
2. **No merge**: one long group lists ~140 overlapping entries.

**Rationale**:
Detail scales with length, and the notes feed every report, so a misread figure must be caught once, here.

**Consequences**:
- **Positive**: more complete needs lists; fewer wrong numbers.
- **Negative**: more Bedrock requests per recording.

---

### Decision 7: Program-wide, versioned, asynchronous reports; numbers from code, words from Claude

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Reports must cover 100 or more interviews, need to be reproducible, and one upload of 10 files should not produce 10 reports.

**Decision**:
A report is a version of a scope (the whole program, or filters and a focus). It records the exact recordings used. Generation is asynchronous (map, merge, write), and a batch counter in DynamoDB triggers exactly one automatic version when the last recording finishes. Statistics are computed by code; Claude writes the prose around them.

**Alternatives Considered**:
1. **A report per recording**: the client wanted one consolidated report per program.
2. **A separate aggregator pipeline step**: a report built from the current recordings needs no extra pipeline state, so regeneration and filters are free.
3. **A synchronous API call**: limited to 29 seconds.

**Rationale**:
Versions keep history, the self-invocation pattern avoids the API Gateway limit, and conditional DynamoDB updates make batch completion safe when recordings finish at the same time.

**Consequences**:
- **Positive**: traceable versions, exact counts, retry of failed builds on demand.
- **Negative**: reports cover one program at a time; a closed browser tab before the batch is closed means no automatic report (the report can be generated manually).

---

### Decision 8: Static frontend on S3 and CloudFront instead of Amplify

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Amplify Hosting builds could not be run in the original development account.

**Decision**:
Export the Next.js app as static files and serve it from a private S3 bucket behind CloudFront. Amplify Hosting is not used.

**Alternatives Considered**:
1. **Amplify Hosting**: its builds were blocked in the development account ("Unable to assume specified IAM Role").
2. **Server-side rendering**: needs compute for no benefit.

**Rationale**:
S3 + CloudFront needs no build service and works the same in the client's account.

**Consequences**:
- **Positive**: low cost and no server to maintain.
- **Negative**: IDs go in the query string; the site URL must be added to CORS once (`-c siteUrl=...`) and passed on later deploys of the Core and Api stacks.

---

### Decision 9: Programs are tags; invited users only

**Date**: 2026-11-28
**Status**: Implemented

**Context**:
Field officers upload from the field and should not manage records. The data is sensitive.

**Decision**:
A program is created by the first upload with a new name; the same name (any case or spacing) always maps to the same program. Only users invited by an administrator can sign in. MFA is deferred.

**Alternatives Considered**:
1. **A create-program step**: an extra step in the field.
2. **Self sign-up**: not acceptable for sensitive data.
3. **MFA now**: deferred because field workers need frictionless access.

**Rationale**:
Simple for field officers, and access is controlled by an administrator.

**Consequences**:
- **Positive**: minimal UI.
- **Negative**: a typo creates a new program; all users see all programs.

---
