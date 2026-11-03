import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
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
      lifecycleRules: [
        {
          id: 'AbortIncompleteMultipart',
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
      ],
      serverAccessLogsBucket: this.accessLogsBucket,
      serverAccessLogsPrefix: 'data-bucket-logs/',
    });

    // --- S3 Bucket Policy: Allow AWS Transcribe service access ---
    // Transcribe reads audio from raw/ and writes transcripts to work/.
    // It accesses S3 directly using its service principal, not the caller's role.
    this.dataBucket.addToResourcePolicy(new iam.PolicyStatement({
      sid: 'AllowTranscribeObjectAccess',
      effect: iam.Effect.ALLOW,
      principals: [new iam.ServicePrincipal('transcribe.amazonaws.com')],
      actions: ['s3:GetObject', 's3:PutObject'],
      resources: [
        `${this.dataBucket.bucketArn}/raw/*`,
        `${this.dataBucket.bucketArn}/work/*`,
      ],
    }));
    this.dataBucket.addToResourcePolicy(new iam.PolicyStatement({
      sid: 'AllowTranscribeBucketAccess',
      effect: iam.Effect.ALLOW,
      principals: [new iam.ServicePrincipal('transcribe.amazonaws.com')],
      actions: ['s3:GetBucketLocation', 's3:ListBucket'],
      resources: [this.dataBucket.bucketArn],
    }));

    // --- KMS Key for token-map encryption ---
    this.tokenMapKey = new kms.Key(this, 'TokenMapKey', {
      enableKeyRotation: true,
      alias: 'acorn/token-map-key',
      description: 'Encrypts the ACoRN token-map DynamoDB table (PII token mappings)',
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // --- DynamoDB: Assessments table ---
    this.assessmentsTable = new dynamodb.TableV2(this, 'AssessmentsTable', {
      partitionKey: { name: 'assessmentId', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // --- DynamoDB: Token-Map table (KMS encrypted) ---
    this.tokenMapTable = new dynamodb.TableV2(this, 'TokenMapTable', {
      partitionKey: { name: 'tokenId', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      encryption: dynamodb.TableEncryptionV2.customerManagedKey(this.tokenMapKey),
      removalPolicy: RemovalPolicy.RETAIN,
    });
  }
}
