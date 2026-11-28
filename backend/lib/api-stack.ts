import * as cdk from 'aws-cdk-lib';
import { Aspects, Duration, Fn, Stack } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as os from 'os';
import * as path from 'path';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';
import { WHISPER_ENDPOINT_NAME, WHISPER_PREFIX } from './whisper-stack.js';
import { PipelineConstruct } from './constructs/pipeline-construct.js';
import { ApiConstruct } from './constructs/api-construct.js';
import { amplifyBranchName } from './hosting-stack.js';

export interface AcornApiStackProps extends cdk.StackProps {
  coreStackName: string;
  hostingStackName: string;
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

    const { coreStackName, hostingStackName, allowedOrigins } = props;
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
    //   parsing, S3/DynamoDB and Bedrock helpers were copy-pasted across all 10 handlers. Plain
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
    // Sonnet 4.6: this account has an accepted Marketplace agreement for it
    // (Sonnet 4.5 subscription is blocked by org policy).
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
    // DynamoDB: create/update recording records
    uploadValidatorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:GetItem'],
      resources: [assessmentsTableArn],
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
      actions: ['dynamodb:GetItem', 'dynamodb:Query'],
      resources: [assessmentsTableArn, recordingsByProgramIndexArn],
    }));
    // Redacted transcripts (clean/) and the per-recording analysis built from them
    // (work/<id>/extracted.json) — never raw audio or other un-redacted work/ files
    programManagerFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/clean/*`, `${bucketArn}/work/*/extracted.json`],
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
      resources: [`${bucketArn}/work/*`],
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
    // Redacted transcripts only (clean/*/redacted.txt) — never raw audio or the PII token map
    reportGeneratorFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/clean/*/redacted.txt`],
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
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/work/*`],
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
      uploadValidatorFn,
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

    // =========================================================================
    // Amplify wiring (frontend env vars + build)
    // Decision: Set env vars from ApiStack via UpdateApp | HostingStack deploys before the API
    //   and cannot import the API URL without a circular reference. UpdateApp REPLACES the whole
    //   env map, so every NEXT_PUBLIC_* var the HostingStack set is repeated here.
    // Decision: Gated on githubRepo (not githubToken) | mirrors hosting-stack.ts.
    // =========================================================================
    if (this.node.tryGetContext('githubRepo')) {
      const amplifyAppId = Fn.importValue(`${hostingStackName}-AmplifyAppId`);
      const branchName = amplifyBranchName(this);
      const amplifyAppArn = `arn:aws:amplify:${this.region}:${this.account}:apps/${amplifyAppId}`;
      const amplifyEnv = {
        AMPLIFY_MONOREPO_APP_ROOT: 'frontend',
        NEXT_PUBLIC_API_URL: apiConstruct.apiUrl,
        NEXT_PUBLIC_AWS_REGION: this.region,
        NEXT_PUBLIC_USER_POOL_ID: userPoolId,
        NEXT_PUBLIC_USER_POOL_CLIENT_ID: Fn.importValue(`${coreStackName}-UserPoolClientId`),
        NEXT_PUBLIC_IDENTITY_POOL_ID: Fn.importValue(`${coreStackName}-IdentityPoolId`),
      };
      const updateEnvCall = {
        service: 'Amplify',
        action: 'updateApp',
        parameters: { appId: amplifyAppId, environmentVariables: amplifyEnv },
        physicalResourceId: PhysicalResourceId.of(`amplify-env-${Date.now()}`),
      };
      const updateEnv = new AwsCustomResource(this, 'UpdateAmplifyAppEnv', {
        onCreate: updateEnvCall,
        onUpdate: updateEnvCall,
        installLatestAwsSdk: false,
        policy: AwsCustomResourcePolicy.fromStatements([
          new iam.PolicyStatement({ actions: ['amplify:UpdateApp'], resources: [amplifyAppArn] }),
        ]),
      });

      // Build only after the env vars (with the API URL) are in place
      const startJobCall = {
        service: 'Amplify',
        action: 'startJob',
        parameters: { appId: amplifyAppId, branchName, jobType: 'RELEASE' },
        physicalResourceId: PhysicalResourceId.of(`amplify-build-${Date.now()}`),
      };
      const triggerBuild = new AwsCustomResource(this, 'TriggerAmplifyBuild', {
        onCreate: startJobCall,
        onUpdate: startJobCall,
        installLatestAwsSdk: false,
        policy: AwsCustomResourcePolicy.fromStatements([
          new iam.PolicyStatement({
            actions: ['amplify:StartJob'],
            // Scoped to this one app; any branch so a branch name with '/' needs no ARN encoding
            resources: [`${amplifyAppArn}/branches/*/jobs/*`],
          }),
        ]),
      });
      triggerBuild.node.addDependency(updateEnv);

      NagSuppressions.addResourceSuppressions(triggerBuild, [{
        id: 'AwsSolutions-IAM5',
        reason: 'amplify:StartJob on the ACoRN Amplify app only. Job IDs are created by the call itself, so the jobs/* suffix is required; branches/* avoids encoding branch names that contain "/".',
      }], true);
      // CDK's shared AwsCustomResource Lambda (one per stack, fixed construct ID)
      NagSuppressions.addResourceSuppressionsByPath(this, `/${this.stackName}/AWS679f53fac002430cb0da5b7982bd2287/ServiceRole/Resource`, [{
        id: 'AwsSolutions-IAM4',
        appliesTo: ['Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole'],
        reason: 'CDK-vended AwsCustomResource Lambda — AWSLambdaBasicExecutionRole grants only CloudWatch Logs access for the function itself.',
      }]);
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
      reason: 'S3 reports/*, work/* and clean/*/redacted.txt wildcards required for dynamic per-program report keys, per-recording extracted JSON and per-recording redacted transcripts (redacted text only).',
    }], true);

    NagSuppressions.addResourceSuppressions(programManagerFn, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 clean/* and work/*/extracted.json wildcards required to read per-recording redacted transcripts and analysis (keys include the recording id)',
    }], true);

    // API Gateway suppressions
    NagSuppressions.addResourceSuppressions(apiConstruct.api, [
      {
        id: 'AwsSolutions-APIG2',
        reason: 'Request validation will be added when Lambda implementations are complete — stub phase',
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
