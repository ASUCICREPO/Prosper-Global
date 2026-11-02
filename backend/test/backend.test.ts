import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { AcornCoreStack } from '../lib/core-stack.js';
import { AcornHostingStack } from '../lib/hosting-stack.js';
import { AcornApiStack } from '../lib/api-stack.js';

describe('ACoRN Backend Stacks', () => {
  const app = new cdk.App();

  const env = { account: '531444096277', region: 'us-east-1' };
  const allowedOrigins = ['http://localhost:3000'];

  const coreStack = new AcornCoreStack(app, 'TestCoreStack', {
    env,
    allowedOrigins,
  });

  const hostingStack = new AcornHostingStack(app, 'TestHostingStack', {
    env,
    coreStackName: coreStack.stackName,
  });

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
    template.resourceCountIs('AWS::DynamoDB::GlobalTable', 2); // assessments + token-map
  });

  test('CoreStack creates KMS key', () => {
    const template = Template.fromStack(coreStack);
    template.resourceCountIs('AWS::KMS::Key', 1);
  });

  test('CoreStack creates Cognito resources', () => {
    const template = Template.fromStack(coreStack);
    template.resourceCountIs('AWS::Cognito::UserPool', 1);
    template.resourceCountIs('AWS::Cognito::UserPoolClient', 1);
    template.resourceCountIs('AWS::Cognito::IdentityPool', 1);
  });

  test('HostingStack synthesizes (empty without GitHub context)', () => {
    const template = Template.fromStack(hostingStack);
    // No Amplify resources when no GitHub context
    template.resourceCountIs('AWS::Amplify::App', 0);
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
});
