# ACoRN — Cost Breakdown

## Monthly Cost Summary

> All costs are estimates based on the public AWS Price List files for US East (N. Virginia), effective 1 November 2026 (see [AWS Pricing](https://aws.amazon.com/pricing/)). Actual costs change with prices, recording length, language and usage. These are estimates only — not contractual pricing guarantees. Free-tier allowances for new accounts are not included.

### Assumptions

- A typical recording is a **30-minute interview** (about 4,500 spoken words, or about 27,000 characters of text).
- Most recordings are **not in English**, so every recording is translated.
- One **upload batch** holds about 5 recordings, and each batch produces one new version of the program report.
- Claude Sonnet 4.6 is called through the **US cross-region inference profile** (`us.anthropic.claude-sonnet-4-6`), so data stays in US Regions.
- The Whisper backup is needed for about **1 recording in 20** (when Amazon Transcribe's confidence is very low).
- Token counts per recording are estimates from the prompt sizes and the length limits in the code. Measure your own with the Bedrock CloudWatch metrics (`InputTokenCount`, `OutputTokenCount`) once real data flows.

### Cost per recording (30 minutes)

| Step | Service | Unit price | Cost |
|------|---------|-----------|-----:|
| Speech to text | Amazon Transcribe (batch) | $0.006 per minute | $0.18 |
| Translate to English | Amazon Translate | $15 per million characters | $0.41 |
| Find personal details | Amazon Comprehend (`DetectPiiEntities` + `DetectEntities`) | $0.0001 per 100 characters, each | $0.05 |
| Check personal details, find location | Claude Sonnet 4.6 (~25k tokens in, ~6k out) | $3.30 in / $16.50 out per million tokens | $0.18 |
| Find needs | Claude Sonnet 4.6 (~37k tokens in, ~13.5k out) | as above | $0.35 |
| Read notes for the report | Claude Sonnet 4.6 (~5k tokens in, ~2k out) | as above | $0.05 |
| Pipeline and storage | Lambda, Step Functions, S3, DynamoDB | — | $0.01 |
| | | **Per recording** | **~$1.23** |

That is about **$0.04 per minute of audio**. Translation and Claude together are about three quarters of it. An English recording skips translation and costs about $0.82.

### Cost per event

| Event | What it uses | Cost |
|-------|--------------|-----:|
| New report version | Claude Sonnet 4.6 merges the notes and writes the report (~40k tokens in, ~10k out) | ~$0.30 |
| Whisper backup wakes up | One ml.g4dn.xlarge GPU at $0.736 per hour, for about 30 minutes (start-up, transcription, idle time before it scales back to zero) | ~$0.37 |

### Fixed monthly cost

| Category | Resources | Monthly Cost |
|----------|-----------|-------------:|
| Encryption | One KMS key for the token map ($1 per key) | $1.00 |
| Website | S3 + CloudFront static site | <$1.00 |
| Sign-in | Amazon Cognito (first 10,000 monthly active users free) | $0.00 |
| Logs | CloudWatch Logs (no retention period is set yet) | ~$1–2 |
| Storage | S3 (audio and working files deleted after 90 days), DynamoDB on demand with point-in-time recovery, Whisper model files | ~$1 |
| Whisper endpoint at rest | SageMaker async endpoint scaled to zero instances | $0.00 |
| | **Fixed total** | **~$4/month** |

---

## Scaling Analysis

### How Costs Change with Usage

| Component | Scaling Pattern | Trigger |
|-----------|----------------|---------|
| **Amazon Translate** | Linear with characters | Each non-English recording |
| **Claude on Bedrock** | Linear with transcript length | Each recording, each report version |
| **Amazon Transcribe** | Linear with audio minutes | Each recording |
| **Amazon Comprehend** | Linear with characters (cheaper above 10M units a month) | Each recording |
| **SageMaker Whisper** | Per wake-up (about 30 minutes of GPU time) | Low-confidence recordings only |
| **S3 / DynamoDB** | Grows with stored data; raw audio and working files expire after 90 days | Data kept over time |
| **Website, API Gateway, Lambda, Step Functions** | Near-zero marginal cost | Request volume |

### Monthly Cost by Usage Level

| Recordings / month | Upload batches | Whisper wake-ups | Monthly Cost |
|-------------------:|---------------:|-----------------:|-------------:|
| **50** | 10 | 3 | **~$70** |
| **200** | 40 | 10 | **~$265** |
| **500** | 100 | 25 | **~$655** |
| **1,000** | 200 | 50 | **~$1,310** |

#### Cost Breakdown by Tier

| Component | 50 | 200 | 500 | 1,000 |
|-----------|---:|----:|----:|------:|
| Amazon Transcribe | $9 | $36 | $90 | $180 |
| Amazon Translate | $20 | $81 | $203 | $405 |
| Amazon Comprehend | $3 | $11 | $27 | $54 |
| Claude (redaction, location, needs, notes) | $29 | $115 | $288 | $576 |
| Claude (report versions) | $3 | $12 | $30 | $59 |
| SageMaker Whisper backup | $1 | $4 | $9 | $18 |
| Pipeline (Lambda, Step Functions, S3, DynamoDB) | $1 | $2 | $5 | $10 |
| Fixed (KMS, site, logs, storage) | $4 | $4 | $4 | $4 |
| **Total** | **~$70** | **~$265** | **~$655** | **~$1,310** |

Longer recordings scale roughly in proportion: a 60-minute interview costs about twice a 30-minute one.

### Ways to Lower the Cost

- **Global inference profile:** Claude through `global.anthropic.claude-sonnet-4-6` is 10% cheaper ($3 / $15 per million tokens), but requests can be served from AWS Regions outside the US. Interview content is sensitive, so agree this with the data owner first.
- **Report versions:** a version is written per upload batch. Uploading recordings in larger batches means fewer versions.
- **Prompt caching:** the long fixed instructions sent with each Claude call could be cached to cut input-token cost. This is not built.
- **Volume discounts:** Comprehend drops to half price above 10 million units a month; Transcribe and Translate have no volume tiers in this Region at the time of writing.

### What Is Not Included

- Data transfer for very large uploads, AWS Support plans, and any Amplify Hosting builds (the optional Amplify app is billed per build minute).
- Taxes and AWS Marketplace terms for the Anthropic model.
