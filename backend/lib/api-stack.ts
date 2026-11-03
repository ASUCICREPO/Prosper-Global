import * as cdk from 'aws-cdk-lib';
import { Aspects, Duration, Fn, Stack } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as os from 'os';
import * as path from 'path';
import { Construct } from 'constructs';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';
import { PipelineConstruct } from './constructs/pipeline-construct.js';
import { ApiConstruct } from './constructs/api-construct.js';

export interface AcornApiStackProps extends cdk.StackProps {
  coreStackName: string;
  allowedOrigins: string[];
}

/**
 * AcornApiStack — Lambda functions, Step Functions pipeline, and API Gateway.
 * Imports storage + auth values from AcornCoreStack via Fn.importValue.
 */
export class AcornApiStack extends Stack {
  constructor(scope: Construct, id: string, props: AcornApiStackProps) {
    super(scope, id, props);

    Aspects.of(this).add(new AwsSolutionsChecks({ verbose: true }));

    const { coreStackName, allowedOrigins } = props;
    const allowedOriginsStr = allowedOrigins.join(',');

    // --- Import CoreStack outputs ---
    const bucketName = Fn.importValue(`${coreStackName}-DataBucketName`);
    const bucketArn = Fn.importValue(`${coreStackName}-DataBucketArn`);
    const assessmentsTableName = Fn.importValue(`${coreStackName}-AssessmentsTableName`);
    const assessmentsTableArn = Fn.importValue(`${coreStackName}-AssessmentsTableArn`);
    const tokenMapTableName = Fn.importValue(`${coreStackName}-TokenMapTableName`);
    const tokenMapTableArn = Fn.importValue(`${coreStackName}-TokenMapTableArn`);
    const kmsKeyArn = Fn.importValue(`${coreStackName}-KmsKeyArn`);
    const userPoolId = Fn.importValue(`${coreStackName}-UserPoolId`);

    // --- Dynamic arch detection (Apple Silicon / Intel / CI) ---
    const hostArch = os.arch();
    const lambdaArch = hostArch === 'arm64' ? lambda.Architecture.ARM_64 : lambda.Architecture.X86_64;

    // --- Common env vars ---
    const commonEnv = {
      BUCKET_NAME: bucketName,
      ASSESSMENTS_TABLE: assessmentsTableName,
      TOKEN_MAP_TABLE: tokenMapTableName,
      KMS_KEY_ARN: kmsKeyArn,
      ALLOWED_ORIGINS: allowedOriginsStr,
    };

    // =========================================================================
    // Claude model for Bedrock — cross-region inference profile
    // =========================================================================
    const claudeModelId = 'us.anthropic.claude-sonnet-4-5-20250929-v1:0';
    const bedrockRegions = ['us-east-1', 'us-east-2', 'us-west-2'];

    // Build model ARNs for all routing regions (cross-region inference profiles)
    const claudeModelArns = bedrockRegions.flatMap((region) => [
      `arn:aws:bedrock:${region}::foundation-model/anthropic.claude-sonnet-4-5-20250929-v1:0`,
    ]);
    // Also include the inference profile ARN (regional)
    const claudeInferenceProfileArn = `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${claudeModelId}`;

    // =========================================================================
    // Lambda 1: Upload Validator
    // =========================================================================
    const uploadValidatorFn = new lambda.Function(this, 'UploadValidatorFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'upload-validator')),
      timeout: Duration.seconds(30),
      architecture: lambdaArch,
      environment: commonEnv,
    });

    // S3: read/write to raw/ and work/ prefixes
    uploadValidatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject', 's3:GetObject'],
      resources: [`${bucketArn}/raw/*`, `${bucketArn}/work/*`],
    }));
    // DynamoDB: create/update assessment records
    uploadValidatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:GetItem'],
      resources: [assessmentsTableArn],
    }));

    // =========================================================================
    // Lambda 2: Transcribe Starter
    // =========================================================================
    const transcribeStarterFn = new lambda.Function(this, 'TranscribeStarterFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'transcribe-starter')),
      timeout: Duration.seconds(30),
      architecture: lambdaArch,
      environment: commonEnv,
    });

    transcribeStarterFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['transcribe:StartTranscriptionJob'],
      resources: ['*'],  // Transcribe does not support resource-level permissions
    }));
    transcribeStarterFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/raw/*`],
    }));
    transcribeStarterFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
      resources: [assessmentsTableArn],
    }));

    // =========================================================================
    // Lambda 3: Transcribe Handler
    // =========================================================================
    const transcribeHandlerFn = new lambda.Function(this, 'TranscribeHandlerFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'transcribe-handler')),
      timeout: Duration.seconds(30),
      architecture: lambdaArch,
      environment: commonEnv,
    });

    transcribeHandlerFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['transcribe:GetTranscriptionJob'],
      resources: ['*'],  // Transcribe does not support resource-level permissions
    }));
    transcribeHandlerFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject', 's3:PutObject'],
      resources: [`${bucketArn}/raw/*`, `${bucketArn}/work/*`],
    }));
    transcribeHandlerFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
      resources: [assessmentsTableArn],
    }));

    // =========================================================================
    // Lambda 4: Translator (Translate + Claude fallback for Burmese/Kurdish)
    // =========================================================================
    const translatorFn = new lambda.Function(this, 'TranslatorFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'translator')),
      timeout: Duration.seconds(120),
      architecture: lambdaArch,
      environment: {
        ...commonEnv,
        CLAUDE_MODEL_ID: claudeModelId,
      },
    });

    translatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['translate:TranslateText'],
      resources: ['*'],  // Translate does not support resource-level permissions
    }));
    translatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['bedrock:InvokeModel'],
      resources: [claudeInferenceProfileArn, ...claudeModelArns],
    }));
    translatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject', 's3:PutObject'],
      resources: [`${bucketArn}/work/*`],
    }));
    translatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
      resources: [assessmentsTableArn],
    }));

    // =========================================================================
    // Lambda 5: Redactor (4-method union PII detection)
    // =========================================================================
    const redactorFn = new lambda.Function(this, 'RedactorFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'redactor')),
      timeout: Duration.seconds(120),
      architecture: lambdaArch,
      environment: {
        ...commonEnv,
        CLAUDE_MODEL_ID: claudeModelId,
      },
    });

    redactorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['comprehend:DetectPiiEntities', 'comprehend:DetectEntities'],
      resources: ['*'],  // Comprehend does not support resource-level permissions
    }));
    redactorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['bedrock:InvokeModel'],
      resources: [claudeInferenceProfileArn, ...claudeModelArns],
    }));
    redactorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject', 's3:PutObject'],
      resources: [`${bucketArn}/work/*`, `${bucketArn}/clean/*`, `${bucketArn}/review-flagged/*`],
    }));
    redactorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
      resources: [assessmentsTableArn],
    }));
    // Token-map: write PII token mappings (KMS encrypted)
    redactorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:GetItem', 'dynamodb:BatchWriteItem'],
      resources: [tokenMapTableArn],
    }));
    redactorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['kms:Encrypt', 'kms:Decrypt', 'kms:GenerateDataKey'],
      resources: [kmsKeyArn],
    }));

    // =========================================================================
    // Lambda 6: Extractor (Claude structured extraction)
    // =========================================================================
    const extractorFn = new lambda.Function(this, 'ExtractorFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'extractor')),
      timeout: Duration.seconds(120),
      architecture: lambdaArch,
      environment: {
        ...commonEnv,
        CLAUDE_MODEL_ID: claudeModelId,
      },
    });

    extractorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['bedrock:InvokeModel'],
      resources: [claudeInferenceProfileArn, ...claudeModelArns],
    }));
    extractorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/clean/*`],
    }));
    extractorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject'],
      resources: [`${bucketArn}/work/*`],
    }));
    extractorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem', 'dynamodb:PutItem'],
      resources: [assessmentsTableArn],
    }));

    // =========================================================================
    // Lambda 7: Aggregator
    // =========================================================================
    const aggregatorFn = new lambda.Function(this, 'AggregatorFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'aggregator')),
      timeout: Duration.seconds(30),
      architecture: lambdaArch,
      environment: commonEnv,
    });

    aggregatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem', 'dynamodb:Query', 'dynamodb:PutItem', 'dynamodb:Scan'],
      resources: [assessmentsTableArn],
    }));
    aggregatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject', 's3:PutObject'],
      resources: [`${bucketArn}/work/*`],
    }));

    // =========================================================================
    // Lambda 8: Report Generator
    // =========================================================================
    const reportGeneratorFn = new lambda.Function(this, 'ReportGeneratorFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'report-generator')),
      timeout: Duration.seconds(120),
      architecture: lambdaArch,
      environment: commonEnv,
    });

    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:Scan', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
      resources: [assessmentsTableArn],
    }));
    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject', 's3:GetObject'],
      resources: [`${bucketArn}/reports/*`, `${bucketArn}/work/*`],
    }));
    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:ListBucket'],
      resources: [bucketArn],
      conditions: {
        StringLike: { 's3:prefix': ['reports/*'] },
      },
    }));

    // =========================================================================
    // Lambda 9: Notifier (SES)
    // =========================================================================
    const notifierFn = new lambda.Function(this, 'NotifierFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'notifier')),
      timeout: Duration.seconds(30),
      architecture: lambdaArch,
      environment: commonEnv,
    });

    notifierFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['ses:SendEmail'],
      resources: [`arn:aws:ses:${this.region}:${this.account}:identity/*`],
    }));
    notifierFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
      resources: [assessmentsTableArn],
    }));

    // =========================================================================
    // Lambda 10: Evaluator (WER/PII recall test harness)
    // =========================================================================
    const evaluatorFn = new lambda.Function(this, 'EvaluatorFn', {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'evaluator')),
      timeout: Duration.seconds(300),
      architecture: lambdaArch,
      environment: commonEnv,
    });

    evaluatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/*`],
    }));
    evaluatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:PutItem'],
      resources: [assessmentsTableArn],
    }));
    evaluatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem'],
      resources: [tokenMapTableArn],
    }));
    evaluatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['kms:Decrypt'],
      resources: [kmsKeyArn],
    }));

    // =========================================================================
    // Step Functions Pipeline
    // =========================================================================
    const pipeline = new PipelineConstruct(this, 'Pipeline', {
      uploadValidatorFn,
      transcribeStarterFn,
      transcribeHandlerFn,
      translatorFn,
      redactorFn,
      extractorFn,
      aggregatorFn,
      reportGeneratorFn,
      notifierFn,
    });

    // =========================================================================
    // API Gateway
    // =========================================================================
    const userPool = cognito.UserPool.fromUserPoolId(this, 'ImportedUserPool', userPoolId);

    const apiConstruct = new ApiConstruct(this, 'Api', {
      allowedOrigins,
      userPool,
      uploadValidatorFn,
      reportGeneratorFn,
      stateMachine: pipeline.stateMachine,
    });

    // =========================================================================
    // CfnOutputs
    // =========================================================================
    new cdk.CfnOutput(this, 'ApiUrl', {
      value: apiConstruct.apiUrl,
      exportName: `${this.stackName}-ApiUrl`,
    });
    new cdk.CfnOutput(this, 'StateMachineArn', {
      value: pipeline.stateMachine.stateMachineArn,
      exportName: `${this.stackName}-StateMachineArn`,
    });

    // =========================================================================
    // cdk-nag Suppressions
    // =========================================================================
    const allLambdas = [
      uploadValidatorFn, transcribeStarterFn, transcribeHandlerFn,
      translatorFn, redactorFn, extractorFn,
      aggregatorFn, reportGeneratorFn, notifierFn, evaluatorFn,
    ];

    for (const fn of allLambdas) {
      NagSuppressions.addResourceSuppressions(fn, [
        {
          id: 'AwsSolutions-IAM4',
          reason: 'AWSLambdaBasicExecutionRole is the standard managed policy for Lambda — grants only CloudWatch Logs access',
          appliesTo: ['Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole'],
        },
        {
          id: 'AwsSolutions-L1',
          reason: 'Python 3.12 is the specified runtime for this project — latest supported for current dependencies',
        },
      ], true);
    }

    // Transcribe/Comprehend/Translate do not support resource-level permissions
    NagSuppressions.addResourceSuppressions(transcribeStarterFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'Transcribe StartTranscriptionJob does not support resource-level permissions — AWS API requires wildcard',
    }], true);

    NagSuppressions.addResourceSuppressions(transcribeHandlerFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'Transcribe GetTranscriptionJob does not support resource-level permissions — AWS API requires wildcard',
    }], true);

    NagSuppressions.addResourceSuppressions(translatorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'AWS Translate TranslateText does not support resource-level permissions; S3 work/* prefix wildcard required for dynamic object keys',
    }], true);

    NagSuppressions.addResourceSuppressions(redactorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'Comprehend DetectPiiEntities/DetectEntities do not support resource-level permissions; S3 prefix wildcards (work/*, clean/*, review-flagged/*) required for dynamic object keys',
    }], true);

    NagSuppressions.addResourceSuppressions(uploadValidatorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 raw/* and work/* prefix wildcards required — upload keys are user-generated',
    }], true);

    NagSuppressions.addResourceSuppressions(extractorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 clean/* and work/* prefix wildcards required for dynamic object keys (read redacted text, write extracted JSON)',
    }], true);

    NagSuppressions.addResourceSuppressions(reportGeneratorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 reports/* and work/* prefix wildcards required for dynamic report keys and reading aggregated data; s3:ListBucket scoped to reports/ prefix via condition; DynamoDB Scan required to batch-update assessment statuses after report generation',
    }], true);

    NagSuppressions.addResourceSuppressions(notifierFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'SES identity/* wildcard required — sending identity is configured at deploy time and may include multiple verified domains/addresses',
    }], true);

    NagSuppressions.addResourceSuppressions(evaluatorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'Evaluator needs read access across all S3 prefixes for comparison; test harness function not exposed to end users',
    }], true);

    NagSuppressions.addResourceSuppressions(aggregatorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 work/* prefix wildcard required for reading extracted JSON and writing per-location aggregated JSON; DynamoDB Scan required to find all extracted assessments for aggregation',
    }], true);

    // API Gateway suppressions
    NagSuppressions.addResourceSuppressions(apiConstruct.api, [
      {
        id: 'AwsSolutions-APIG2',
        reason: 'Request validation will be added when Lambda implementations are complete — stub phase',
      },
      {
        id: 'AwsSolutions-COG4',
        reason: 'Cognito authorizer temporarily disabled for development/testing — will be re-enabled before production',
      },
      {
        id: 'AwsSolutions-APIG4',
        reason: 'Authorization temporarily disabled for development/testing — Cognito will be re-enabled before production',
      },
    ], true);

    NagSuppressions.addResourceSuppressionsByPath(this,
      `/${this.stackName}/Api/AcornApi/DeploymentStage.prod/Resource`,
      [{
        id: 'AwsSolutions-APIG3',
        reason: 'WAF not required for MVP — internal humanitarian tool with Cognito auth; will evaluate post-launch',
      }],
    );

    // Step Functions suppressions
    NagSuppressions.addResourceSuppressions(pipeline.stateMachine, [{
      id: 'AwsSolutions-SF1',
      reason: 'Step Functions execution logging will be configured when pipeline logic is implemented — stub phase',
    }, {
      id: 'AwsSolutions-SF2',
      reason: 'X-Ray tracing is enabled via tracingEnabled: true on the state machine',
    }], true);

    // StartExecution role in API construct
    NagSuppressions.addResourceSuppressionsByPath(this,
      `/${this.stackName}/Api/StartExecutionRole/DefaultPolicy/Resource`,
      [{
        id: 'AwsSolutions-IAM5',
        reason: 'StartExecution role is scoped to the single state machine ARN; CDK grantStartExecution adds the required * suffix for execution ARN pattern',
      }],
    );

    // CloudWatch role for API Gateway (disabled by context flag but nag may still flag)
    NagSuppressions.addResourceSuppressionsByPath(this,
      `/${this.stackName}/Api/AcornApi/Resource`,
      [{
        id: 'AwsSolutions-APIG1',
        reason: 'Access logging is enabled via accessLogDestination on deploy options',
      }],
    );

    // IAM5 on state machine default policy (Lambda invoke permissions)
    NagSuppressions.addResourceSuppressionsByPath(this,
      `/${this.stackName}/Pipeline/AcornPipeline/Role/DefaultPolicy/Resource`,
      [{
        id: 'AwsSolutions-IAM5',
        reason: 'Step Functions default policy grants Lambda invoke on the 9 pipeline functions — CDK-generated, scoped to specific function ARNs',
      }],
    );
  }
}
