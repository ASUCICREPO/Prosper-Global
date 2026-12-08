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
import { WHISPER_ENDPOINT_NAME, WHISPER_PREFIX } from './whisper-stack.js';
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
    const recordingsByProgramIndexArn = `${assessmentsTableArn}/index/byProgram`;
    const programsTableName = Fn.importValue(`${coreStackName}-ProgramsTableName`);
    const programsTableArn = Fn.importValue(`${coreStackName}-ProgramsTableArn`);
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
      PROGRAMS_TABLE: programsTableName,
      TOKEN_MAP_TABLE: tokenMapTableName,
      KMS_KEY_ARN: kmsKeyArn,
      ALLOWED_ORIGINS: allowedOriginsStr,
    };

    // Decision: Shared common module as a Lambda layer | logging, CORS responses, assessmentId
    //   parsing, S3/DynamoDB and Bedrock helpers are shared by every handler. Plain
    //   LayerVersion from our own source (pure Python, no pip/Docker); the asset's `python/`
    //   root makes it importable as `from common import ...`.
    const commonLayer = new lambda.LayerVersion(this, 'CommonLayer', {
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', '_common'), {
        exclude: ['**/__pycache__/**', '**/*.pyc'],
      }),
      compatibleRuntimes: [lambda.Runtime.PYTHON_3_13],
      compatibleArchitectures: [lambdaArch],
      description: 'Shared ACoRN helpers: logging, CORS/response, S3/DynamoDB, Bedrock',
    });

    // =========================================================================
    // Claude model for Bedrock — cross-region inference profile
    // =========================================================================
    // Decision: single source of truth here, passed to every Lambda as CLAUDE_MODEL_ID |
    //   using the model requires Bedrock model access to be enabled for it in the
    //   deployment account/region (see docs/aws-prerequisites.md) — a one-time setup step
    //   for whichever account deploys this stack, not specific to any one account.
    const claudeModelId = 'us.anthropic.claude-sonnet-4-6';
    const bedrockRegions = ['us-east-1', 'us-east-2', 'us-west-2'];

    // Build model ARNs for all routing regions (cross-region inference profiles)
    const claudeModelArns = bedrockRegions.flatMap((region) => [
      `arn:aws:bedrock:${region}::foundation-model/anthropic.claude-sonnet-4-6`,
    ]);
    // Also include the inference profile ARN (regional)
    const claudeInferenceProfileArn = `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${claudeModelId}`;

    // =========================================================================
    // Lambda 1: Upload Validator
    // =========================================================================
    const uploadValidatorFn = new lambda.Function(this, 'UploadValidatorFn', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'upload-validator')),
      timeout: Duration.seconds(30),
      architecture: lambdaArch,
      layers: [commonLayer],
      environment: commonEnv,
    });

    // S3: read/write to raw/ and work/ prefixes
    uploadValidatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject', 's3:GetObject'],
      resources: [`${bucketArn}/raw/*`, `${bucketArn}/work/*`],
    }));
    // DeleteObject: _handle_start_pipeline removes an oversized upload from raw/ after
    // rejecting it (see MAX_UPLOAD_SIZE_BYTES check in handler.py) so it isn't left behind.
    uploadValidatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:DeleteObject'],
      resources: [`${bucketArn}/raw/*`],
    }));
    // DynamoDB: create/update recording records
    uploadValidatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:GetItem'],
      resources: [assessmentsTableArn],
    }));
    // DynamoDB: check for a same-name recording already uploaded to this program (byProgram GSI)
    uploadValidatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:Query'],
      resources: [recordingsByProgramIndexArn],
    }));
    // DynamoDB: create the program on first use of its name (tag), record the upload's location
    uploadValidatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
      resources: [programsTableArn],
    }));

    // =========================================================================
    // Lambda: Program Manager (programs, their recordings, redacted transcripts)
    // =========================================================================
    const programManagerFn = new lambda.Function(this, 'ProgramManagerFn', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'program-manager')),
      timeout: Duration.seconds(29),
      architecture: lambdaArch,
      layers: [commonLayer],
      environment: commonEnv,
    });

    programManagerFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:Scan'],
      resources: [programsTableArn],
    }));
    programManagerFn.addToRolePolicy(new iam.PolicyStatement({
      // Scan: _list_programs reads every recording once (grouped by programId in Python)
      // instead of one byProgram Query per program — see _scan_all_recordings in handler.py.
      actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:Scan'],
      resources: [assessmentsTableArn, recordingsByProgramIndexArn],
    }));
    // Redacted transcripts and the per-recording analysis built from them (both in clean/) —
    // never raw audio or un-redacted work/ files
    programManagerFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/clean/*`],
    }));

    // =========================================================================
    // Lambda 2: Transcribe Starter
    // =========================================================================
    const transcribeStarterFn = new lambda.Function(this, 'TranscribeStarterFn', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'transcribe-starter')),
      timeout: Duration.seconds(30),
      architecture: lambdaArch,
      layers: [commonLayer],
      environment: commonEnv,
    });

    transcribeStarterFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['transcribe:StartTranscriptionJob', 'transcribe:GetTranscriptionJob'],
      resources: ['*'],  // Transcribe does not support resource-level permissions
    }));
    transcribeStarterFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/raw/*`],
    }));
    transcribeStarterFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject', 's3:GetObject'],
      resources: [`${bucketArn}/work/*`],
    }));
    transcribeStarterFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetBucketLocation', 's3:ListBucket'],
      resources: [bucketArn],
    }));
    transcribeStarterFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
      resources: [assessmentsTableArn],
    }));

    // =========================================================================
    // Lambda 3: Transcribe Handler
    // =========================================================================
    const transcribeHandlerFn = new lambda.Function(this, 'TranscribeHandlerFn', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'transcribe-handler')),
      timeout: Duration.minutes(5), // copies the audio when it goes to Whisper
      memorySize: 2048,
      architecture: lambdaArch,
      layers: [commonLayer],
      environment: { ...commonEnv, WHISPER_ENDPOINT: WHISPER_ENDPOINT_NAME, WHISPER_PREFIX },
    });
    // Second speech-to-text engine (AcornWhisperStack, optional)
    transcribeHandlerFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['sagemaker:InvokeEndpointAsync'],
      resources: [`arn:${this.partition}:sagemaker:${this.region}:${this.account}:endpoint/${WHISPER_ENDPOINT_NAME}`],
    }));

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
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'translator')),
      timeout: Duration.minutes(15), // long recordings need several Claude calls
      memorySize: 512,
      architecture: lambdaArch,
      layers: [commonLayer],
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
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'redactor')),
      timeout: Duration.minutes(15), // long recordings need several Claude calls
      memorySize: 512,
      architecture: lambdaArch,
      layers: [commonLayer],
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
      resources: [`${bucketArn}/work/*`, `${bucketArn}/clean/*`],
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
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'extractor')),
      timeout: Duration.minutes(15), // long recordings need several Claude calls
      memorySize: 512,
      architecture: lambdaArch,
      layers: [commonLayer],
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
      resources: [`${bucketArn}/clean/*/extracted.json`],
    }));
    extractorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem', 'dynamodb:PutItem'],
      resources: [assessmentsTableArn],
    }));

    // =========================================================================
    // Lambda 7: Report Generator (consolidated, versioned program reports)
    // =========================================================================
    // Decision: async build, 15 min timeout | API requests and the pipeline only create the
    //   version (seconds); the function then invokes itself to have Claude write it — map →
    //   merge → write over 100+ interviews takes minutes, beyond API Gateway's 29s.
    const reportGeneratorFn = new lambda.Function(this, 'ReportGeneratorFn', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'report-generator')),
      timeout: Duration.minutes(15),
      memorySize: 1024,
      architecture: lambdaArch,
      layers: [commonLayer],
      environment: {
        ...commonEnv,
        CLAUDE_MODEL_ID: claudeModelId,
      },
    });
    // A failed build marks its version 'failed' itself; never re-run a long, costly build
    reportGeneratorFn.configureAsyncInvoke({ retryAttempts: 0 });

    // Self-invocation for the background build. A separate Policy (not the role's default
    // policy) avoids a function ↔ policy dependency cycle.
    new iam.Policy(this, 'ReportGeneratorSelfInvoke', {
      roles: [reportGeneratorFn.role!],
      statements: [new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [reportGeneratorFn.functionArn] })],
    });
    // Claude writes the report
    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['bedrock:InvokeModel'],
      resources: [claudeInferenceProfileArn, ...claudeModelArns],
    }));
    // Anonymized files only: redacted transcripts and analysis notes — never raw audio, work/
    // or the PII token map
    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/clean/*/redacted.txt`, `${bucketArn}/clean/*/extracted.json`],
    }));

    // Recordings: list a program's recordings, mark them reported
    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem'],
      resources: [assessmentsTableArn, recordingsByProgramIndexArn],
    }));
    // Programs: read program, bump version counters, store/list report versions
    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:Query', 'dynamodb:Scan'],
      resources: [programsTableArn],
    }));
    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject', 's3:GetObject'],
      resources: [`${bucketArn}/reports/*`],
    }));

    // =========================================================================
    // Lambda 9: Notifier (SES)
    // =========================================================================
    const notifierFn = new lambda.Function(this, 'NotifierFn', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'notifier')),
      timeout: Duration.seconds(30),
      architecture: lambdaArch,
      layers: [commonLayer],
      environment: commonEnv,
    });

    // Decision: No IAM grants until notification is implemented | the handler only logs and
    //   passes the report result through; add ses:SendEmail (scoped to the verified identity)
    //   together with the SES code. Least privilege — no unused permissions.

    // =========================================================================
    // Lambda 10: Evaluator (WER/PII recall test harness)
    // =========================================================================
    const evaluatorFn = new lambda.Function(this, 'EvaluatorFn', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.lambda_handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', 'lambda', 'evaluator')),
      timeout: Duration.seconds(300),
      architecture: lambdaArch,
      layers: [commonLayer],
      environment: commonEnv,
    });

    // Decision: No IAM grants until the evaluation harness is implemented | the stub previously
    //   held bucket-wide s3:GetObject plus token-map read + KMS decrypt (i.e. access to original
    //   PII) without using any of it. Grant scoped access alongside the WER/PII-recall code.

    // =========================================================================
    // Step Functions Pipeline
    // =========================================================================
    const pipeline = new PipelineConstruct(this, 'Pipeline', {
      transcribeStarterFn,
      transcribeHandlerFn,
      translatorFn,
      redactorFn,
      extractorFn,
      reportGeneratorFn,
      notifierFn,
      assessmentsTableName,
      assessmentsTableArn,
      kmsKeyArn,
    });

    // POST /pipeline/start runs in the upload Lambda (idempotent start, CORS allow-list)
    uploadValidatorFn.addEnvironment('STATE_MACHINE_ARN', pipeline.stateMachine.stateMachineArn);
    pipeline.stateMachine.grantStartExecution(uploadValidatorFn);

    // =========================================================================
    // API Gateway
    // =========================================================================
    const userPool = cognito.UserPool.fromUserPoolId(this, 'ImportedUserPool', userPoolId);

    const apiConstruct = new ApiConstruct(this, 'Api', {
      allowedOrigins,
      userPool,
      uploadValidatorFn,
      reportGeneratorFn,
      programManagerFn,
    });

    // Decision: 90-day log retention | logs can hold recording ids and error details; keeping
    //   them forever adds cost and exposure. Set on each function's CDK-managed log group
    //   (feature flag useCdkManagedLogGroup), so the existing groups are updated in place.
    for (const fn of [uploadValidatorFn, programManagerFn, transcribeStarterFn, transcribeHandlerFn, translatorFn, redactorFn, extractorFn, reportGeneratorFn, notifierFn, evaluatorFn]) {
      const cfnLogGroup = fn.logGroup.node.defaultChild as logs.CfnLogGroup | undefined;
      if (!cfnLogGroup) throw new Error('Enable the @aws-cdk/aws-lambda:useCdkManagedLogGroup flag (cdk.json) for log retention');
      cfnLogGroup.retentionInDays = logs.RetentionDays.THREE_MONTHS;
    }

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
      reportGeneratorFn, programManagerFn, notifierFn, evaluatorFn,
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
          reason: 'Python 3.13 matches the CIC reference runtime (SportX); move to 3.14 after validating boto3/runtime behaviour',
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
      reason: 'Comprehend DetectPiiEntities/DetectEntities do not support resource-level permissions; S3 prefix wildcards (work/*, clean/*) required for dynamic object keys',
    }], true);

    NagSuppressions.addResourceSuppressions(uploadValidatorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 raw/* and work/* prefix wildcards required — upload keys are user-generated',
    }], true);

    NagSuppressions.addResourceSuppressions(extractorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 clean/* wildcards required for dynamic object keys (read redacted text, write extracted JSON)',
    }], true);

    NagSuppressions.addResourceSuppressions(reportGeneratorFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 reports/*, clean/*/redacted.txt and clean/*/extracted.json wildcards required for dynamic per-program report keys and per-recording anonymized files.',
    }], true);

    NagSuppressions.addResourceSuppressions(programManagerFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 clean/* wildcard required to read per-recording redacted transcripts and analysis (keys include the recording id)',
    }], true);

    // AwsSolutions-APIG2 (request validation) is not suppressed: every POST method now has a
    // RequestValidator requiring a non-empty body (see ApiConstruct's BodyRequiredValidator);
    // the per-field rules stay in the Lambda handlers (parse_json_body / _validation_error).

    NagSuppressions.addResourceSuppressionsByPath(this,
      `/${this.stackName}/Api/AcornApi/DeploymentStage.prod/Resource`,
      [{
        id: 'AwsSolutions-APIG3',
        reason: 'WAF not required for MVP — internal humanitarian tool with Cognito auth; will evaluate post-launch',
      }],
    );

    // Step Functions suppressions
    // AwsSolutions-SF1 (execution logging) is not suppressed: the state machine now logs
    // ALL events to CloudWatch (see PipelineConstruct).
    NagSuppressions.addResourceSuppressions(pipeline.stateMachine, [{
      id: 'AwsSolutions-SF2',
      reason: 'X-Ray tracing is enabled via tracingEnabled: true on the state machine',
    }], true);



    // CloudWatch role for API Gateway (disabled by context flag but nag may still flag)
    NagSuppressions.addResourceSuppressionsByPath(this,
      `/${this.stackName}/Api/AcornApi/Resource`,
      [{
        id: 'AwsSolutions-APIG1',
        reason: 'Access logging is enabled via accessLogDestination on deploy options',
      }],
    );

    // Account-level API Gateway CloudWatch role (ApiConstruct): AWS's documented approach for
    // registering this one-time, per-account/region setting is the managed policy
    // AmazonAPIGatewayPushToCloudWatchLogs — there is no narrower/custom equivalent AWS offers
    // for this specific account setting, and the role can only be assumed by apigateway.amazonaws.com.
    NagSuppressions.addResourceSuppressionsByPath(this,
      `/${this.stackName}/Api/ApiGatewayCloudWatchRole/Resource`,
      [{
        id: 'AwsSolutions-IAM4',
        reason: 'AmazonAPIGatewayPushToCloudWatchLogs is the AWS-documented managed policy for the account-level API Gateway CloudWatch role; no customer-managed equivalent exists for this account setting.',
        appliesTo: ['Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AmazonAPIGatewayPushToCloudWatchLogs'],
      }],
    );

    // IAM5 on state machine default policy (Lambda invoke permissions)
    NagSuppressions.addResourceSuppressionsByPath(this,
      `/${this.stackName}/Pipeline/AcornPipeline/Role/DefaultPolicy/Resource`,
      [{
        id: 'AwsSolutions-IAM5',
        reason: 'Step Functions default policy grants Lambda invoke on the pipeline functions — CDK-generated, scoped to specific function ARNs',
      }],
    );
  }
}
