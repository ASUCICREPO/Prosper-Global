#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { AcornCoreStack } from '../lib/core-stack.js';
import { AcornHostingStack } from '../lib/hosting-stack.js';
import { AcornApiStack } from '../lib/api-stack.js';
import { AcornWhisperStack } from '../lib/whisper-stack.js';

const app = new cdk.App();

// --- CORS origins ---
// amplifyAppUrl from CDK context (comma-separated main + branch preview URLs).
// Always include localhost for local development.
// siteUrl: the CloudFront site URL (scripts/deploy-frontend.sh passes it).
const contextOrigins = ['amplifyAppUrl', 'siteUrl'].flatMap((key) =>
  ((app.node.tryGetContext(key) as string | undefined) ?? '').split(',').map((o) => o.trim()).filter(Boolean),
);
const allowedOrigins = Array.from(new Set([...contextOrigins, 'http://localhost:3000']));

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
  hostingStackName: hostingStack.stackName,
  allowedOrigins,
});

// Explicit dependency chain: Core → Hosting → Api
hostingStack.addStackDependency(coreStack);
apiStack.addStackDependency(hostingStack);

// Optional second speech-to-text engine (GPU, scales to zero). Not a dependency of the API.
const whisperStack = new AcornWhisperStack(app, 'AcornWhisperStack', {
  env,
  coreStackName: coreStack.stackName,
});
whisperStack.addStackDependency(coreStack);
