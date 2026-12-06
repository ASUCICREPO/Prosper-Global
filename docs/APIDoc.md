# ACoRN APIs

This document provides comprehensive API documentation for ACoRN.

---

## Overview

The ACoRN API is a REST API on Amazon API Gateway, used by the web app. It lets a signed-in user upload recordings into a program (through presigned S3 URLs), start and follow processing, read programs, redacted transcripts and per-recording analysis, and generate and read versioned program reports. Interview data is returned only in anonymized form.

Routes by Lambda function:

| Route | Function |
|-------|----------|
| `POST /upload`, `GET /status/{assessmentId}`, `POST /pipeline/start` | `upload-validator` |
| `GET /programs`, `GET /programs/{programId}`, `GET /recordings/{recordingId}/transcript`, `GET /recordings/{recordingId}/analysis` | `program-manager` |
| `GET /reports`, `GET` and `POST /programs/{programId}/reports`, `GET /programs/{programId}/reports/{reportId}`, `POST .../reports/{reportId}/retry`, `POST /programs/{programId}/batches/{batchId}/complete` | `report-generator` |

In the API a "recording" is the DynamoDB `assessment` item; the path `status/{assessmentId}` takes the recording ID.

---

## Base URL

```
https://<api-id>.execute-api.<region>.amazonaws.com/prod/
```

The exact value is the `ApiUrl` output of `AcornApiStack` (see the [Deployment Guide](./deploymentGuide.md)).

**Example:**
```
https://abc123def4.execute-api.us-east-1.amazonaws.com/prod/
```

---

## Authentication

Every route (not CORS preflight `OPTIONS`) uses an Amazon Cognito user pool authorizer. Send the signed-in user's **ID token** as the value of the `Authorization` header (the token itself; the web app does not add a `Bearer` prefix). The web app gets it from Amplify with `fetchAuthSession()`. A missing or invalid token is rejected by API Gateway with `401` before any function runs. The signed-in user's identity (`sub`, `email`, `name`) is read from the verified token, not from the request body.

Browsers must call from an allowed origin: the site URL(s) configured at deployment and `http://localhost:3000`. The response `Access-Control-Allow-Origin` echoes the request origin when it is allowed.

### Headers Required
| Header | Description | Required |
|--------|-------------|----------|
| `Authorization` | Cognito ID token | Yes |
| `Content-Type` | `application/json` (requests with a body) | Yes, for POST |

---

## 1) Uploads and Pipeline

A recording is uploaded in three calls: `POST /upload` creates it and returns a presigned URL, the client `PUT`s the audio to S3, and `POST /pipeline/start` starts processing. The presigned `PUT` URL itself has no size limit, so `POST /pipeline/start` checks the uploaded object's size and rejects (and removes) anything over 500 MB before the pipeline runs — enough for a multi-hour, high-bitrate field interview.

---

#### POST /upload — Create a recording and get a presigned upload URL

- **Purpose**: Creates the recording (status `uploaded`) in a program and returns a presigned S3 `PUT` URL valid for 3600 seconds. The program is created if the name is new. The uploader is the authenticated user.

- **Request body**:
```json
{
  "programName": "string - required unless programId is given; at most 120 characters",
  "programId": "string - existing program id, used when programName is not given",
  "fileName": "string - required; no '/', '\\' or null characters; at most 255 characters",
  "contentType": "string - required; must start with 'audio/'",
  "batchId": "string - optional; 8-64 letters, digits or dashes; recordings with the same value form one upload batch",
  "metadata": {
    "location": "string - optional, at most 200 characters",
    "language": "string - optional, at most 20 characters, e.g. fr-FR, es-US, sw-KE, ar-AE, my-MM; empty means auto-detect",
    "date": "string - optional interview date YYYY-MM-DD, not in the future",
    "notes": "string - optional, at most 2000 characters"
  }
}
```

- **Example request**:
```json
{
  "programName": "Eastern Region 2026",
  "batchId": "0b7e2f3a-5c1d-4e8a-9f60-2d1c3b4a5e6f",
  "fileName": "2026-11-20 10-30-00 interview-12.m4a",
  "contentType": "audio/mp4",
  "metadata": { "language": "sw-KE", "date": "2026-11-19" }
}
```

- **Response**:
```json
{
  "assessmentId": "string - the recording id (UUID)",
  "programId": "string - e.g. prg-eastern-region-2026",
  "uploadUrl": "string - presigned URL; PUT the file here with the same Content-Type",
  "s3Key": "string - raw/<assessmentId>/<fileName>"
}
```

- **Example response**:
```json
{
  "assessmentId": "3f0c9a3e-8a54-4f4b-9a5e-1c2d3e4f5a6b",
  "programId": "prg-eastern-region-2026",
  "uploadUrl": "https://<bucket>.s3.<region>.amazonaws.com/raw/3f0c9a3e-.../...?X-Amz-Signature=...",
  "s3Key": "raw/3f0c9a3e-8a54-4f4b-9a5e-1c2d3e4f5a6b/2026-11-20 10-30-00 interview-12.m4a"
}
```

The program id is derived from the name: lower-cased, non-letters and non-digits replaced by `-`, prefixed `prg-` (at most 80 characters of name), so "Eastern Region 2026" and "eastern-region 2026" are the same program. A location typed in `metadata.location` is also added to the program's location list.

- **Status codes**:
  - `200 OK` - recording created
  - `400 Bad Request` - invalid body (message names the problem, for example "Only audio files can be uploaded")
  - `401 Unauthorized` - no signed-in user
  - `404 Not Found` - `programId` given but no such program
  - `500 Internal Server Error`

---

#### POST /pipeline/start — Start processing a recording

- **Purpose**: Starts one Step Functions execution for an uploaded recording. The execution name is the recording id, so repeating the request is safe.

- **Request body**:
```json
{
  "assessmentId": "string - recording id (UUID), required"
}
```

- **Response**:
```json
{
  "executionArn": "string",
  "startDate": "string - ISO 8601 (present when a new execution was started)",
  "alreadyStarted": "boolean - true when an execution for this recording already exists"
}
```

- **Status codes**:
  - `200 OK` - started, or already started
  - `400 Bad Request` - `assessmentId` is not a valid UUID
  - `401 Unauthorized` - no signed-in user
  - `404 Not Found` - recording not found
  - `400 Bad Request` - the uploaded file exceeds the 500 MB limit (the object is deleted from S3)
  - `409 Conflict` - the audio object is not in S3 yet ("The audio file didn't finish uploading. Upload it again.")
  - `500 Internal Server Error`

---

#### GET /status/{assessmentId} — Recording status

- **Purpose**: Returns the current state of one recording.

- **Path parameters**:
| Parameter | Type | Description |
|-----------|------|-------------|
| `assessmentId` | string | Recording id |

- **Response**: a recording object (also returned inside program details):
```json
{
  "id": "string",
  "programId": "string",
  "batchId": "string",
  "status": "uploaded | transcribing | transcribed | translated | redacted | extracted | reported | failed",
  "fileName": "string",
  "location": "string - typed location, else the detected one, else 'Unknown location' once processed, else ''",
  "recordingDate": "string - YYYY-MM-DD, interview date else upload date",
  "uploadDate": "string - YYYY-MM-DD",
  "language": "string - chosen or detected, e.g. sw-KE",
  "transcriptionConfidence": "number | null - percent",
  "transcriptionEngine": "string - 'transcribe' or 'whisper'",
  "uploadedBy": "string",
  "uploadedByEmail": "string",
  "notes": "string",
  "interviewDate": "string",
  "createdAt": "string - ISO 8601",
  "stages": [{ "name": "Upload | Transcribe | Translate | Redact | Extract | Report", "status": "complete | in-progress | failed | pending" }],
  "reportId": "string",
  "reportedAt": "string",
  "failedAt": "string",
  "failureReason": "string",
  "needCount": "number | null",
  "maxSeverity": "string - critical | high | medium | low | ''"
}
```

- **Status codes**:
  - `200 OK`
  - `400 Bad Request` - missing id
  - `404 Not Found` - `Recording not found`
  - `500 Internal Server Error`

---

## 2) Programs and Recordings

---

#### GET /programs — List programs

- **Purpose**: Returns every program, newest activity first. Programs are created by uploads, never by a separate call.

- **Response**:
```json
{
  "programs": [{
    "id": "string",
    "name": "string",
    "description": "string",
    "createdBy": "string",
    "createdAt": "string",
    "updatedAt": "string",
    "recordingCount": "number",
    "processedCount": "number - extracted, aggregated or reported",
    "failedCount": "number",
    "processingCount": "number",
    "reportedCount": "number - included in a whole-program report",
    "lastUploadAt": "string",
    "firstRecordingDate": "string",
    "lastRecordingDate": "string",
    "languages": ["string"],
    "locations": ["string"]
  }]
}
```

- **Status codes**: `200 OK`, `500 Internal Server Error`

---

#### GET /programs/{programId} — Program with its recordings

- **Purpose**: Returns one program (same fields as the list) plus `recordings`, an array of recording objects (see GET /status) sorted newest first.

- **Path parameters**:
| Parameter | Type | Description |
|-----------|------|-------------|
| `programId` | string | Program id, e.g. `prg-eastern-region-2026` |

- **Status codes**: `200 OK`, `404 Not Found` (`Program not found`), `500 Internal Server Error`

---

#### GET /recordings/{recordingId}/transcript — Redacted transcript

- **Purpose**: Returns the anonymized English transcript, for verification.

- **Response**:
```json
{
  "recordingId": "string",
  "fileName": "string",
  "transcript": "string - lines such as 'spk_0: ...' with tokens like [PII-PERSON-3]"
}
```

- **Status codes**: `200 OK`, `404 Not Found` (`Recording not found`, or `Redacted transcript not available yet`)

---

#### GET /recordings/{recordingId}/analysis — Per-recording analysis (read-only)

- **Purpose**: Returns the extractor's notes and the redaction counts.

- **Response**:
```json
{
  "recordingId": "string",
  "available": "boolean - false before extraction, or after the 90-day expiry of work/ files",
  "summary": "string",
  "locationMentioned": "string",
  "needs": [{
    "category": "food | water | shelter | health | education | protection | livelihood | other",
    "severity": "critical | high | medium | low",
    "description": "string",
    "affectedPopulation": "string",
    "quote": "string - verbatim, or ''"
  }],
  "urgentIssues": ["string"],
  "recommendations": ["string"],
  "keyQuotes": ["string"],
  "demographics": { "totalMentioned": 0, "children": 0, "women": 0, "elderly": 0, "disabled": 0 },
  "redaction": {
    "total": "number | null - identifiers removed",
    "checks": { "regex": 0, "comprehendPii": 0, "comprehendEntities": 0, "claude": 0 }
  }
}
```

- **Status codes**: `200 OK`, `404 Not Found` (`Recording not found`), `500 Internal Server Error`

---

## 3) Reports

A report is a version of a scope: the whole program (`scope: "program"`), or filters and/or a focus (`scope: "filtered"`). Generation is asynchronous: the request returns `202` with status `generating`, and the version is `ready` or `failed` a few minutes later. Poll the list route.

---

#### POST /programs/{programId}/reports — Generate a report version

- **Request body** (all fields optional; an empty body means the whole program):
```json
{
  "locations": ["string - at most 50; case-insensitive"],
  "dateFrom": "string - YYYY-MM-DD, upload date, inclusive",
  "dateTo": "string - YYYY-MM-DD, upload date, inclusive",
  "focus": "string - free text, at most 500 characters"
}
```

- **Example request**:
```json
{ "locations": ["Kassala, Kassala, Sudan"], "dateFrom": "2026-11-01", "focus": "All needs, with extra attention to water" }
```

- **Response** `202 Accepted`: a report object:
```json
{
  "id": "string - e.g. 20261128101500-a1b2c3",
  "programId": "string",
  "programName": "string",
  "version": "number - counted per scope (same filters and focus continue the same sequence)",
  "scope": "program | filtered",
  "scopeKey": "string",
  "scopeLabel": "string - e.g. 'All locations · From 01 Nov 2026'",
  "filters": { "locations": ["string"], "dateFrom": "string", "dateTo": "string" },
  "focus": "string",
  "status": "generating | ready | failed",
  "analysis": "written | figures | legacy",
  "error": "string",
  "trigger": "manual | auto",
  "generatedBy": "string - user name, or 'Automatic'",
  "generatedAt": "string - ISO 8601",
  "recordingCount": "number",
  "recordingIds": ["string - the exact recordings used"],
  "locations": ["string"],
  "totalNeeds": "number",
  "criticalNeeds": "number",
  "size": "number - bytes of HTML, once ready",
  "batch": { "id": "string", "recordingCount": 0, "failedFiles": ["string"], "uploadedBy": "string" }
}
```
`batch` is present on automatic reports. `analysis: "figures"` means Claude's written analysis could not be produced and the report holds figures and notes only.

- **Status codes**:
  - `202 Accepted`
  - `400 Bad Request` - invalid filters (for example `dateFrom` after `dateTo`, more than 50 locations, bad date)
  - `404 Not Found` - `Program not found`
  - `409 Conflict` - `No processed recordings match these filters`

---

#### GET /programs/{programId}/reports — List versions

- **Response**: `{ "reports": [ <report object>, ... ] }`, newest first.
- **Status codes**: `200 OK`

---

#### GET /reports — List reports across programs

- **Query parameters**:
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `programId` | string | No | Only this program's reports |

- **Response**: `{ "reports": [ <report object>, ... ] }`, newest first.

---

#### GET /programs/{programId}/reports/{reportId} — Read a report

- **Query parameters**:
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `format` | string | No | `html` (default) or `md` for editable Markdown |

- **Response**: not JSON. `Content-Type: text/html` (a self-contained page) or `text/markdown; charset=utf-8`. All model output is HTML-escaped in the page. Show it in a sandboxed iframe.

- **Status codes**:
  - `200 OK`
  - `404 Not Found` - `Report not found`
  - `409 Conflict` - the report is still being written, or failed (message in the body)

---

#### POST /programs/{programId}/reports/{reportId}/retry — Rebuild a failed version

- **Purpose**: Rebuilds a version that is `failed` (or that has been `generating` for more than 20 minutes) in place: same version number, recordings, filters and focus. Only one retry can start at a time.
- **Request body**: none (send `{}`).
- **Response** `202 Accepted`: the report object.
- **Status codes**: `202`, `404 Not Found` (`Report not found`), `409 Conflict` (`This report is ready or is already being written.`)

---

#### POST /programs/{programId}/batches/{batchId}/complete — Close an upload batch

- **Purpose**: Called by the client after sending every file of an upload: tells the backend how many recordings the batch waits for. The first call wins. When all of them have finished (processed or failed), one All-scope report version is generated automatically.

- **Request body**:
```json
{ "recordingCount": "integer, 1-500 - how many pipelines were started for this batch" }
```

- **Response**:
```json
{ "batchId": "string", "reportId": null, "waiting": true }
```
or, when this call finds the batch complete, `{ "batchId": "...", "reportId": "...", "version": 3 }`; `{ "batchId": "...", "reportId": null, "skipped": true }` when nothing in the batch was processed.

- **Status codes**: `200 OK`, `400 Bad Request` (`recordingCount must be a number between 1 and 500`), `404 Not Found` (`Program not found`)

---

## Internal pipeline events (not part of the HTTP API)

Step Functions passes a payload between Lambdas, starting with `{ "assessmentId": "<recording id>" }`. The `report-generator` also accepts `{ "assessmentId", "outcome": "processed" | "failed" }` from the state machine, and `{ "mode": "buildReport", "programId", "reportId" }` from itself (asynchronous build). These are not callable through API Gateway.

---

## Response Format

JSON routes return the object shown for the route. Errors always use the same shape.

### Success Response
```json
{
  "programs": []
}
```

### Error Response
```json
{
  "message": "Program not found"
}
```
API Gateway itself returns `{"message": "Unauthorized"}` style bodies for rejected tokens and throttling. They carry CORS headers so a browser can read them.

---

## Error Codes

| Code | Name | Description |
|------|------|-------------|
| `400` | Bad Request | Invalid body, id, date or filter; the message names the problem |
| `401` | Unauthorized | Missing or invalid Cognito ID token, or no signed-in user |
| `403` | Forbidden | Can be returned by API Gateway for some authorizer rejections; the web app treats 401 and 403 alike ("session expired") |
| `404` | Not Found | Program, recording or report does not exist, or the route is unknown |
| `409` | Conflict | Audio not uploaded yet; no recordings match; report not ready or not retryable |
| `429` | Too Many Requests | API Gateway throttling |
| `500` | Internal Server Error | Unexpected failure; the message is always `Internal server error` and details are in the Lambda logs |

---

## Rate Limiting

API Gateway applies one throttle to the `prod` stage:

- **Requests per second**: 50
- **Requests per day**: no quota is configured
- **Burst limit**: 100

Report generation is bounded by Amazon Bedrock quotas rather than by the API. Claude calls use adaptive retries.

---

## SDK / Client Examples

The examples assume you already have a Cognito ID token for the signed-in user (the web app obtains it with the Amplify JavaScript sign-in library). They are illustrations, not scripts from the repository.

### JavaScript/TypeScript
```typescript
const apiUrl = 'https://<api-id>.execute-api.<region>.amazonaws.com/prod';

const response = await fetch(`${apiUrl}/upload`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: idToken,
  },
  body: JSON.stringify({
    programName: 'Eastern Region 2026',
    fileName: 'interview-12.m4a',
    contentType: 'audio/mp4',
    metadata: { language: 'sw-KE' },
  }),
});
const { assessmentId, uploadUrl } = await response.json();

// Upload the audio straight to S3, then start processing
await fetch(uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': 'audio/mp4' } });
await fetch(`${apiUrl}/pipeline/start`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: idToken },
  body: JSON.stringify({ assessmentId }),
});
```

### Python
```python
import requests

api_url = 'https://<api-id>.execute-api.<region>.amazonaws.com/prod'
headers = {'Content-Type': 'application/json', 'Authorization': id_token}

reports = requests.get(f'{api_url}/programs/prg-eastern-region-2026/reports', headers=headers).json()['reports']
report = requests.post(
    f'{api_url}/programs/prg-eastern-region-2026/reports',
    headers=headers,
    json={'focus': 'Food security'},
).json()
```

### cURL
```bash
curl -X POST 'https://<api-id>.execute-api.<region>.amazonaws.com/prod/programs/prg-eastern-region-2026/reports' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: <id-token>' \
  -d '{
    "locations": ["Kassala, Kassala, Sudan"]
  }'
```

---

## Changelog

| Version | Date | Changes |
|---------|------|---------|
| unversioned | 2026-11-28 | The API has no version number. This document describes the routes in `backend/lib/constructs/api-construct.ts` as of this date. |

---

## Support

For API-related issues or questions:
- Open an issue in the project's GitHub repository
- See the [Architecture Deep Dive](./architectureDeepDive.md) for how each function works
