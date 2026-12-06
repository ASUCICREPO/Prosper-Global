import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { AcornCoreStack } from '../lib/core-stack.js';
import { AcornHostingStack } from '../lib/hosting-stack.js';
import { AcornApiStack } from '../lib/api-stack.js';

describe('ACoRN Backend Stacks', () => {
  // Same Lambda log-group behaviour as cdk.json
  const app = new cdk.App({ context: { '@aws-cdk/aws-lambda:useCdkManagedLogGroup': true } });

  const env = { account: '123456789012', region: 'us-east-1' };
  const allowedOrigins = ['http://localhost:3000'];

  const coreStack = new AcornCoreStack(app, 'TestCoreStack', {
    env,
    allowedOrigins,
  });

  const hostingStack = new AcornHostingStack(app, 'TestHostingStack', { env });

  const apiStack = new AcornApiStack(app, 'TestApiStack', {
    env,
    coreStackName: coreStack.stackName,
    allowedOrigins,
  });

  test('CoreStack creates S3 data bucket', () => {
    const template = Template.fromStack(coreStack);
    template.resourceCountIs('AWS::S3::Bucket', 2); // data + access logs
  });

  test('CoreStack creates DynamoDB tables', () => {
    const template = Template.fromStack(coreStack);
    template.resourceCountIs('AWS::DynamoDB::GlobalTable', 3); // assessments + token-map + programs
  });

  test('CoreStack programs table and recordings-by-program index', () => {
    const template = Template.fromStack(coreStack);
    template.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      KeySchema: [
        { AttributeName: 'programId', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
    });
    template.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      GlobalSecondaryIndexes: [Match.objectLike({
        IndexName: 'byProgram',
        KeySchema: [
          { AttributeName: 'programId', KeyType: 'HASH' },
          { AttributeName: 'createdAt', KeyType: 'RANGE' },
        ],
      })],
    });
  });

  test('ApiStack requires Cognito on every non-preflight method', () => {
    const template = Template.fromStack(apiStack);
    template.resourceCountIs('AWS::ApiGateway::Authorizer', 1);
    const methods = Object.values(template.findResources('AWS::ApiGateway::Method'))
      .map((m) => m.Properties as { HttpMethod: string; AuthorizationType?: string });
    const unauthenticated = methods.filter((m) => m.HttpMethod !== 'OPTIONS' && m.AuthorizationType !== 'COGNITO_USER_POOLS');
    expect(methods.length).toBeGreaterThan(8);
    expect(unauthenticated).toEqual([]);
  });

  test('ApiStack exposes program routes and drops the per-file aggregator step', () => {
    const template = Template.fromStack(apiStack);
    for (const part of ['programs', '{programId}', 'reports', 'recordings', 'transcript', 'batches', '{batchId}', 'complete']) {
      template.hasResourceProperties('AWS::ApiGateway::Resource', { PathPart: part });
    }
    const definition = JSON.stringify(template.findResources('AWS::StepFunctions::StateMachine'));
    expect(definition).toContain('ReportGenerate');
    // Failed recordings still finish their upload batch
    expect(definition).toContain('BatchFinishFailed');
    expect(definition).not.toContain('Aggregate');
  });

  test('CoreStack creates KMS key', () => {
    const template = Template.fromStack(coreStack);
    template.resourceCountIs('AWS::KMS::Key', 1);
  });

  test('CoreStack user pool allows admin-created accounts only', () => {
    const template = Template.fromStack(coreStack);
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      AdminCreateUserConfig: Match.objectLike({ AllowAdminCreateUserOnly: true }),
      Policies: { PasswordPolicy: Match.objectLike({ TemporaryPasswordValidityDays: 7 }) },
    });
  });

  test('CoreStack creates Cognito resources and no Identity Pool', () => {
    const template = Template.fromStack(coreStack);
    template.resourceCountIs('AWS::Cognito::UserPool', 1);
    template.resourceCountIs('AWS::Cognito::UserPoolClient', 1);
    // No Identity Pool: the app never calls AWS services directly from the browser —
    // uploads go through presigned URLs issued by upload-validator.
    template.resourceCountIs('AWS::Cognito::IdentityPool', 0);
  });

  test('HostingStack creates no Amplify resources, even with old GitHub context', () => {
    const ghApp = new cdk.App({ context: { githubRepo: 'org/repo' } });
    const template = Template.fromStack(new AcornHostingStack(ghApp, 'GhHosting', { env }));
    template.resourceCountIs('AWS::Amplify::App', 0);
    template.resourceCountIs('AWS::Amplify::Branch', 0);
  });

  test('HostingStack serves the static frontend from private S3 via CloudFront', () => {
    const template = Template.fromStack(hostingStack);
    template.resourceCountIs('AWS::CloudFront::Distribution', 1);
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    });
    template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  });

  test('Pipeline start goes through a Lambda (no direct AWS integration)', () => {
    const template = Template.fromStack(apiStack).toJSON();
    const awsIntegrations = Object.values(template.Resources as Record<string, { Type: string; Properties: any }>)
      .filter((r) => r.Type === 'AWS::ApiGateway::Method' && r.Properties.Integration?.Type === 'AWS');
    expect(awsIntegrations).toHaveLength(0);
  });

  test('Report versions can be retried through the API', () => {
    const template = Template.fromStack(apiStack).toJSON();
    const paths = Object.values(template.Resources as Record<string, { Type: string; Properties: any }>)
      .filter((r) => r.Type === 'AWS::ApiGateway::Resource')
      .map((r) => r.Properties.PathPart);
    expect(paths).toContain('retry');
  });

  test('ApiStack creates Lambda functions', () => {
    const template = Template.fromStack(apiStack);
    template.resourceCountIs('AWS::Lambda::Function', 10);
  });

  test('ApiStack creates Step Functions state machine', () => {
    const template = Template.fromStack(apiStack);
    template.resourceCountIs('AWS::StepFunctions::StateMachine', 1);
  });

  test('ApiStack creates API Gateway', () => {
    const template = Template.fromStack(apiStack);
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
  });
  test('Transcription polling waits outside Lambda and only then translates', () => {
    const template = Template.fromStack(apiStack).toJSON();
    const machine: any = Object.values(template.Resources).find((r: any) => r.Type === 'AWS::StepFunctions::StateMachine');
    const definition = machine.Properties.DefinitionString['Fn::Join'][1]
      .map((part: any) => typeof part === 'string' ? part : 'TOKEN').join('');
    const states = JSON.parse(definition).States;
    expect(states.TranscribeStart.Next).toBe('WaitForTranscription');
    expect(states.WaitForTranscription).toMatchObject({ Type: 'Wait', Seconds: 15, Next: 'TranscribeHandle' });
    expect(states.TranscribeHandle.Next).toBe('TranscriptionComplete');
    expect(states.TranscriptionComplete.Choices[0]).toMatchObject({ StringEquals: 'transcribing', Next: 'WaitForTranscription' });
    expect(states.TranscriptionComplete.Default).toBe('Translate');
  });

  test('Data bucket retains SSL and public access protection without Transcribe service grants', () => {
    const template = Template.fromStack(coreStack);
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true, BlockPublicPolicy: true,
        IgnorePublicAcls: true, RestrictPublicBuckets: true,
      },
      VersioningConfiguration: { Status: 'Enabled' },
    });
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({
        Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } },
      })]) },
    });
    expect(JSON.stringify(template.toJSON())).not.toContain('transcribe.amazonaws.com');
  });

  test('Removed personal details (token map) expire through DynamoDB TTL', () => {
    Template.fromStack(coreStack).hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
    });
  });

  test('Every Lambda log group and the API access log keep logs for 90 days', () => {
    const template = Template.fromStack(apiStack);
    const groups = Object.values(template.findResources('AWS::Logs::LogGroup')) as { Properties: { RetentionInDays: number } }[];
    expect(groups.length).toBeGreaterThanOrEqual(11);
    groups.forEach((g) => expect(g.Properties.RetentionInDays).toBe(90));
  });

  test('The report generator reads only anonymized files (clean/), never work/', () => {
    const policies = JSON.stringify(Template.fromStack(apiStack).findResources('AWS::IAM::Policy'));
    const reportPolicy = Object.entries(Template.fromStack(apiStack).findResources('AWS::IAM::Policy'))
      .find(([id]) => id.startsWith('ReportGeneratorFn'));
    expect(reportPolicy).toBeDefined();
    expect(JSON.stringify(reportPolicy![1])).not.toContain('/work/');
    expect(policies).toContain('/clean/*/extracted.json');
  });

});
