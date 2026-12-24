![ASU AI CIC Logo](./media/project-closure/ASU-AI-CIC-logo.png)

**Project Completion Documentation**

# ACoRN

**Prepared for Prosper Global**

![Prosper Global Logo](./media/project-closure/prosper-global-logo.png)

![Powered by AWS](./media/project-closure/powered-by-aws.png)

**Authors:** Ankitha Reddy Mekala, Jenny Nguyen (ASU AI Cloud Innovation Center)

**Project Closure Date:** 08-December-26

---

**Table of Contents**

1. [Executive Summary](#1-executive-summary)
2. [Project Overview](#2-project-overview)
3. [Project Performance](#3-project-performance)
4. [Development](#4-development)
5. [Challenges](#5-challenges)
6. [Future Scope](#6-future-scope)
7. [Appendix](#7-appendix)

---

## 1. Executive Summary

Prosper Global program staff need to learn from large numbers of community consultation interviews, held in several languages, without exposing the people who gave them. Field officers record these interviews offline.

ACoRN, built by the ASU AI Cloud Innovation Center (CIC) and powered by AWS, turns those recordings into anonymized English transcripts and consolidated program reports. An officer uploads audio through a web app. Each recording is transcribed, translated to English, stripped of personal details and analyzed for needs. Claude on Amazon Bedrock then writes a versioned report across the whole program.

**Delivered capabilities**

- Batch audio upload, with programs created automatically from the name typed at upload.
- Speech to text with Amazon Transcribe, an optional WhisperX backup, and a quality gate that refuses unreliable transcripts.
- Anonymization that combines pattern rules, two Amazon Comprehend checks and Claude.
- Per-recording needs, urgent issues, recommendations and quotes, with figures checked against the transcript.
- Versioned program reports with location, date and topic filters, charts, cited recordings and Markdown download.
- One-command deployment into an AWS account, with infrastructure defined in AWS CDK.

**Intended benefit:** staff can review many interviews in several languages from one place and reach a shareable report without reading original, identifiable transcripts. Time saved and redaction accuracy have not been measured.

**Status at handoff:** this is a proof of concept. Before production use, note that redaction recall has not been measured, every signed-in user can see every program, MFA is not enabled, and Burmese audio has not been transcribed successfully in testing.

---

## 2. Project Overview

### 2.1 AWS Leads

- Arun Arunachalam – Sr. Solutions Architect
- Rachel Hayden – Project Manager / Partner Engagements Lead
- Shawna Piper – Innovation Lead

### 2.2 ASU Build Team

- Ankitha Reddy Mekala – Full Stack Developer
- Jenny Nguyen – UI/UX Designer
- Harsh Tita – Supporting Full Stack Developer

### 2.3 Project Timeline

05-October-26 – 08-December-26

### 2.4 Project Timeline and Sprints

| Item # | Iterations | Deliverables | Date planned |
| :---- | :---- | :---- | :---- |
| **1** | **Pre POC** | Scope agreement and corpus planning | **Sep 2026** |
| **2** | **Pre POC** | Prosper Global builds synthetic corpus; discovery readout sign-off | **Sep 2026** |
| **3** | **Weeks 1–2** | Speech-to-text pipeline build and multi-language testing | **5–16 Oct** |
| **4** | **Weeks 3–4** | Translation and anonymization pipeline build and testing | **19–30 Oct** |
| **5** | **Weeks 5–6** | Extraction, pattern detection, and evaluation harness | **2–13 Nov** |
| **6** | **Week 7** | End-to-end testing, documentation, CDK deployment, and open-source release | **16–20 Nov** |

*Dates are the planned schedule from the engagement plan.*

---

## 3. Project Performance

### 3.1 Problem Statement

Community consultations produce many hours of recorded interviews in different languages. To use them, staff have to transcribe, translate, anonymize and compare them, then write up what communities need.

- **Volume:** program staff need to read hundreds of interviews.
- **Language:** interviews are held in French, Spanish, Swahili, Arabic, Burmese and other languages.
- **Privacy:** interviews name people and contain details that can single someone out, including displaced people.
- **Connectivity:** recordings are made in the field, often offline, and uploaded later.
- **Reliability:** speech-to-text returns text even when it has not understood the audio, and that text can lead to invented findings.

### 3.2 Project Scope

#### In Scope

- Web app with sign-in for invited users, upload, processing status, anonymized transcripts and reports.
- Upload of MP3, WAV, M4A, AAC, OGG and FLAC files, up to 500 MB each.
- Transcription, translation to English, anonymization, location detection and needs extraction.
- Versioned reports per program, with filters for location and upload date and an optional topic focus.
- 90-day retention for original audio, un-redacted working files and removed personal details.
- Infrastructure as code, deployment and teardown scripts, backend tests and documentation.

#### Out of Scope

- Recording audio inside the app.
- Deleting recordings, reports or programs from the app.
- Viewing original (un-redacted) transcripts in the app.
- Roles and per-program permissions, and multi-factor authentication.
- Email notifications (the `notifier` function is a placeholder).
- Automated accuracy measurement (the `evaluator` function is a placeholder).
- Reports that cover more than one program.

### 3.3 Deliverables

- Web application (Next.js, hosted on Amazon S3 and CloudFront).
- AWS infrastructure in four CDK stacks: Core, Hosting, API and the optional Whisper backup.
- Processing pipeline (AWS Step Functions and AWS Lambda).
- REST API secured with Amazon Cognito.
- `deploy.sh` and `destroy.sh` scripts.
- Source code under the MIT License, with Python and CDK tests.
- Documentation: [README](../README.md), [User Guide](./userGuide.md), [Deployment Guide](./deploymentGuide.md), [AWS Prerequisites](./aws-prerequisites.md), [API Documentation](./APIDoc.md), [Architecture Deep Dive](./architectureDeepDive.md), [Modification Guide](./modificationGuide.md), [Cost Estimate](./costEstimate.md) and [Future Improvements](./future-improvements.md).

---

## 4. Development

### 4.1 UI/UX

![UI/UX Design Process](./media/project-closure/UI-UX-design-process.png)

#### Who are the users of this application?

- **Field officers**, who record community interviews and upload them.
- **Program staff**, who follow processing, read anonymized transcripts and produce reports.
- **Administrators**, who invite users through the Amazon Cognito console.

The app does not enforce these as separate roles. Every signed-in user has the same access.

#### Why are the users using this application?

To turn recordings into evidence about community needs: what people need, where, how urgently, and in their own words, without seeing who said it.

#### What is the customer opportunity statement?

Give Prosper Global program teams a consistent, privacy-conscious way to turn multilingual field interviews into consultation reports that can be traced back to the recordings used.

#### User Interface

| Screen | What the user does there |
| :--- | :--- |
| Sign in | Signs in with an invited account and sets a new password on first use. |
| Programs | Sees each program's locations, languages, dates, processing progress and report state. |
| Upload recordings | Adds files and sets program, location, language, notes and interview dates. |
| Program page | Follows each file through the pipeline and generates reports. |
| Recording page | Reads and downloads the anonymized transcript and processing details. |
| Reports and report viewer | Filters reports, switches versions, saves as PDF or downloads Markdown. |

### 4.2 System Architecture

ACoRN is serverless. A static web app calls a REST API, audio goes straight to Amazon S3 through presigned URLs, and one Step Functions execution processes each recording.

#### Architecture Diagram

![Architecture Diagram](./media/architecture.png)

> **Note:** this diagram is a simplified design view. Where it differs from the text below, the text reflects the code. The build uses one data bucket with prefixes, saves analysis notes in `clean/`, writes one report per program (with a section on differences between locations), and does not configure CloudTrail.

#### Workflow Description

1. **Upload:** the app creates a recording, uploads the audio to `raw/` and starts the pipeline.
2. **Transcribe:** Amazon Transcribe converts speech to text with speaker labels. If it fails or is unsure, WhisperX is tried when deployed. If neither is reliable, the recording stops with a reason.
3. **Translate:** Amazon Translate handles French, Spanish, Swahili and Arabic. Claude handles other languages and is the fallback. English passes through.
4. **Anonymize:** the location is read from the original-language transcript, then personal details in the English text are replaced with `[PII-…]` tokens.
5. **Analyze:** Claude extracts needs from the redacted text segment by segment. Code merges duplicates, checks that quotes are verbatim and checks figures.
6. **Report:** when the last file of an upload batch finishes, one new program report is written. Users can also generate filtered or focused versions.

### 4.3 Technology Stack

#### Frontend

- **Next.js 15 and React 19:** static export with Tailwind CSS 4.
- **AWS Amplify libraries:** used for Cognito sign-in only.
- **Hosting:** private Amazon S3 bucket behind Amazon CloudFront.

#### Backend Services

- **Amazon API Gateway:** REST API with a Cognito authorizer and throttling.
- **AWS Lambda (Python 3.13):** ten functions, two of them placeholders, sharing one layer.
- **AWS Step Functions:** one execution per recording, with retries and a 4-hour limit.
- **Amazon Cognito:** admin-created accounts only.

#### Data Storage

- **Amazon S3:** a versioned data bucket (`raw/`, `work/`, `clean/`, `reports/`, `models/`), plus access-log and website buckets.
- **Amazon DynamoDB:** tables for recordings, programs and reports, and the PII token map.
- **AWS KMS:** customer-managed key for the token map.

#### AI/ML Services

- **Amazon Bedrock:** Claude Sonnet 4.6 (`us.anthropic.claude-sonnet-4-6`).
- **Amazon Transcribe:** primary speech to text.
- **WhisperX on Amazon SageMaker:** optional backup on an asynchronous endpoint that scales to zero.
- **Amazon Translate** and **Amazon Comprehend:** translation and PII or entity detection.

#### Infrastructure

- **AWS CDK (TypeScript):** all stacks, checked with cdk-nag.
- **AWS CodeBuild:** runs the deployment started by `deploy.sh`.
- **Amazon CloudWatch and AWS X-Ray:** logs, tracing and the Whisper wake-up alarm.

### 4.4 Key Features Implementation

#### Feature 1: Reliable transcription

A quality gate refuses transcripts with low word confidence, an uncertain language or too little speech. Whisper output is also checked for looping text and mixed writing systems. A refused recording never reaches the notes or a report.

#### Feature 2: Layered anonymization

Four methods are merged: regular expressions, Comprehend PII detection, Comprehend entity detection and Claude. Claude quotes what to remove and code locates it, so tokens replace whole words and leave speaker labels alone. Removed text is stored in an encrypted token map that expires after 90 days. If one check cannot run, processing continues and the failed check is recorded.

#### Feature 3: Location detection with evidence

Place names are redacted later, so the interview location is read first, from the original-language transcript. It is kept only when the quoted evidence appears in the transcript.

#### Feature 4: Detailed needs extraction

Each segment of about 10 minutes gets its own pass, so detail grows with interview length. Each need has a category, severity, affected population and supporting quote where one is available.

#### Feature 5: Consolidated, versioned reports

Code computes the statistics and Claude writes the text around them. Quotes and citations are verified, and sentences with figures that cannot be matched are listed for checking. Each version records the recordings used. If Claude is unavailable, a figures-only version is produced.

#### Feature 6: Upload safeguards

A file name already used in the same program is rejected. Files over 500 MB are removed before processing. Repeating a start request does not start a second pipeline run.

### 4.5 Deployment

#### Prerequisites

- An AWS account, with a US region (`us-east-1` recommended).
- Access to Claude Sonnet 4.6 enabled in Amazon Bedrock.
- The first user's email address.
- Only for the Whisper backup: SageMaker quota for at least one `ml.g4dn.xlarge` endpoint instance.

#### Deployment Steps

1. Open AWS CloudShell in the chosen region.
2. Run:
   ```bash
   git clone https://github.com/ASUCICREPO/Prosper-Global.git
   cd Prosper-Global
   chmod +x deploy.sh
   ./deploy.sh
   ```
3. Answer the prompts for the first user's email and the Whisper backup, then confirm.
4. Open the website address printed at the end and sign in with the emailed temporary password.

See the [Deployment Guide](./deploymentGuide.md) for verification, adding users and teardown.

#### Testing at Handoff

The 181 Python tests in `backend/test/` and the 20 CDK tests in `backend/test/backend.test.ts` pass. The Python tests run with `unittest` and do not call AWS. The web app has no automated tests.

#### Estimated Running Cost

These are estimates from the [Cost Estimate](./costEstimate.md) (US East list prices effective 1 November 2026), not quotes. A 30-minute non-English recording costs about $1.23, with about $4 a month in fixed costs.

| Recordings per month | Estimated monthly cost |
| ---: | ---: |
| 50 | ~$70 |
| 200 | ~$265 |
| 500 | ~$655 |
| 1,000 | ~$1,310 |

---

## 5. Challenges

- **Speech engines returned confident nonsense for audio they did not understand.**
  - **Solution:** a quality gate, a Whisper backup and a clear failure reason. The thresholds come from a small test set (13 understood and 3 not understood recordings) and should be re-tuned.
- **Burmese audio could not be understood by either engine.**
  - **Status:** unresolved. Such recordings stop with a reason.
- **Model-supplied character positions redacted the wrong words.**
  - **Solution:** Claude returns the exact text and line, and code finds the position.
- **Redaction removed the place names needed to group findings.**
  - **Solution:** detect the location from the original transcript before redaction.
- **A single request found only a handful of needs, however long the interview.**
  - **Solution:** extract segment by segment, then merge duplicates.
- **Figures were sometimes attached to the wrong unit or group.**
  - **Solution:** check each sentence containing a number against the passages where it was spoken.
- **Reports take minutes, but API Gateway allows 29 seconds.**
  - **Solution:** generate reports asynchronously and show their status.
- **Uploading many files could produce many reports.**
  - **Solution:** count each batch in DynamoDB and create one report when it finishes.
- **Amplify Hosting builds were blocked in the development account.**
  - **Solution:** export a static site and serve it from S3 and CloudFront.
- **The Whisper GPU is slow to start and subject to account quotas.**
  - **Solution:** keep it optional, in its own stack, scaled to zero when idle. The first request after a quiet period waits about 10 minutes.

---

## 6. Future Scope

**Recommended before wider use with real interview data**

- **Roles and per-program access:** limit each user to their own programs and actions.
- **Multi-factor authentication:** especially for administrators and anyone allowed to see original data.
- **Redaction and transcription evaluation:** build the `evaluator` to measure PII recall and word error rate by language.
- **Human review of anonymization:** check transcripts before findings are shared, particularly when a redaction check failed.
- **Deletion:** remove recordings, reports and programs on request, with an audit record.

**Further enhancements**

- **Authorized access to original transcripts:** with approval, a recorded reason and an audit trail.
- **Email notifications:** report ready or recording failed, through Amazon SES.
- **More languages and dialects:** for example Amharic, Tigrinya or Somali, each tested with real recordings.
- **Cross-program reports.**
- **Frontend tests.**
- **Lower cost:** prompt caching for the long fixed instructions.

See [Future Improvements](./future-improvements.md) for more detail.

---

## 7. Appendix

**GitHub Repository:** <https://github.com/ASUCICREPO/Prosper-Global>

**Additional resources**

- [Architecture Deep Dive](./architectureDeepDive.md)
- [User Guide](./userGuide.md)
- [API Documentation](./APIDoc.md)
