import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

export interface StorageConstructProps {
  allowedOrigins: string[];
}

/**
 * Storage construct: S3 data + access-logs buckets, DynamoDB assessments + token-map
 * tables, KMS key for token-map encryption.
 */
export class StorageConstruct extends Construct {
  public readonly dataBucket: s3.Bucket;
  public readonly accessLogsBucket: s3.Bucket;
  public readonly assessmentsTable: dynamodb.TableV2;
  public readonly tokenMapTable: dynamodb.TableV2;
  public readonly programsTable: dynamodb.TableV2;
  public readonly tokenMapKey: kms.Key;

  constructor(scope: Construct, id: string, props: StorageConstructProps) {
    super(scope, id);

    const { allowedOrigins } = props;

    // --- S3 Access Logs Bucket ---
    this.accessLogsBucket = new s3.Bucket(this, 'AccessLogsBucket', {
      enforceSSL: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [
        { expiration: Duration.days(90) },
      ],
    });

    // --- S3 Data Bucket ---
    this.dataBucket = new s3.Bucket(this, 'DataBucket', {
      enforceSSL: true,
      versioned: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.RETAIN,
      cors: [
        {
          allowedOrigins,
          allowedMethods: [
            s3.HttpMethods.GET,
            s3.HttpMethods.PUT,
            s3.HttpMethods.POST,
          ],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag'],
        },
      ],
      // Decision: 90-day retention for pre-redaction data | raw/ (original audio) and work/
      //   (transcripts, translations, extracted JSON) contain un-redacted PII and are only needed
      //   while an assessment is processed. Reports (reports/) and redacted text (clean/) are kept.
      //   The bucket is versioned, so expired objects' noncurrent versions are purged too —
      //   otherwise the PII would survive behind a delete marker.
      lifecycleRules: [
        {
          id: 'AbortIncompleteMultipart',
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
        ...['raw/', 'work/'].map((prefix) => ({
          id: `Expire-${prefix.replace('/', '')}-90d`,
          prefix,
          expiration: Duration.days(90),
          noncurrentVersionExpiration: Duration.days(1),
        })),
        {
          id: 'CleanupExpiredDeleteMarkers',
          expiredObjectDeleteMarker: true,
        },
      ],
      serverAccessLogsBucket: this.accessLogsBucket,
      serverAccessLogsPrefix: 'data-bucket-logs/',
    });

    // Batch transcription uses the caller's scoped S3 permissions in ApiStack.
    // Keep SSL enforcement and Block Public Access; no service-wide bucket grants.

    // --- KMS Key for token-map encryption ---
    this.tokenMapKey = new kms.Key(this, 'TokenMapKey', {
      enableKeyRotation: true,
      alias: 'acorn/token-map-key',
      description: 'Encrypts the ACoRN token-map DynamoDB table (PII token mappings)',
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // --- DynamoDB: Assessments table (one item per uploaded recording) ---
    // Decision: Keep the existing physical table for recordings | "Assessment" is now called a
    //   "Recording" in the UI; renaming the table would mean a data migration for no functional
    //   gain. The byProgram index lists a program's recordings in upload order.
    this.assessmentsTable = new dynamodb.TableV2(this, 'AssessmentsTable', {
      partitionKey: { name: 'assessmentId', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.RETAIN,
      globalSecondaryIndexes: [{
        indexName: 'byProgram',
        partitionKey: { name: 'programId', type: dynamodb.AttributeType.STRING },
        sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING },
      }],
    });

    // --- DynamoDB: Programs table (programs + their report versions) ---
    // Decision: Single table, pk=programId / sk=PROGRAM | REPORT#<reportId> | one table holds a
    //   program and its report history; listing a program's versions is one Query. Fewer
    //   resources than separate programs/reports tables.
    this.programsTable = new dynamodb.TableV2(this, 'ProgramsTable', {
      partitionKey: { name: 'programId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // --- DynamoDB: Token-Map table (KMS encrypted) ---
    // Decision: 90-day retention for removed personal details | same period as raw/ and work/;
    //   the redactor sets expiresAt and DynamoDB TTL deletes the item (usually within 48 hours).
    this.tokenMapTable = new dynamodb.TableV2(this, 'TokenMapTable', {
      partitionKey: { name: 'tokenId', type: dynamodb.AttributeType.STRING },
      timeToLiveAttribute: 'expiresAt',
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      encryption: dynamodb.TableEncryptionV2.customerManagedKey(this.tokenMapKey),
      removalPolicy: RemovalPolicy.RETAIN,
    });
  }
}
