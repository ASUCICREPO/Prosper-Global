#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { AcornCoreStack } from '../lib/core-stack.js';
import { AcornHostingStack } from '../lib/hosting-stack.js';
import { AcornApiStack } from '../lib/api-stack.js';

const app = new cdk.App();

// --- CORS origins ---
// amplifyAppUrl from CDK context (comma-separated main + branch preview URLs).
// Always include localhost for local development.
const amplifyAppUrl = app.node.tryGetContext('amplifyAppUrl') as string | undefined;
const amplifyOrigins = amplifyAppUrl
  ? amplifyAppUrl.split(',').map((o) => o.trim()).filter(Boolean)
  : [];
const allowedOrigins = Array.from(
  new Set([...amplifyOrigins, 'http://localhost:3000']),
);

const env: cdk.Environment = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION,
};

const coreStack = new AcornCoreStack(app, 'AcornCoreStack', {
  env,
  allowedOrigins,
});

const hostingStack = new AcornHostingStack(app, 'AcornHostingStack', {
  env,
  coreStackName: coreStack.stackName,
});

const apiStack = new AcornApiStack(app, 'AcornApiStack', {
  env,
  coreStackName: coreStack.stackName,
  allowedOrigins,
});

// Explicit dependency chain: Core → Hosting → Api
hostingStack.addStackDependency(coreStack);
apiStack.addStackDependency(hostingStack);
