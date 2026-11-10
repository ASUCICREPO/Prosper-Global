import * as cdk from 'aws-cdk-lib';
import { Aspects, Stack } from 'aws-cdk-lib';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import { Construct } from 'constructs';
import { AwsSolutionsChecks } from 'cdk-nag';

export interface AcornHostingStackProps extends cdk.StackProps {
  coreStackName: string;
}

/**
 * AcornHostingStack — Amplify hosting for the Next.js frontend.
 * Conditional: only creates Amplify resources when githubToken + githubRepo context is provided.
 * Allows local development without GitHub connection.
 */
export class AcornHostingStack extends Stack {
  constructor(scope: Construct, id: string, props: AcornHostingStackProps) {
    super(scope, id, props);

    Aspects.of(this).add(new AwsSolutionsChecks({ verbose: true }));

    const githubToken = this.node.tryGetContext('githubToken') as string | undefined;
    const githubRepo = this.node.tryGetContext('githubRepo') as string | undefined;

    if (githubRepo && githubToken) {
      const [githubOwner, repoName] = githubRepo.split('/');

      const amplifyApp = new amplify.CfnApp(this, 'AmplifyApp', {
        name: 'acorn-frontend',
        repository: `https://github.com/${githubOwner}/${repoName}`,
        accessToken: githubToken,
        platform: 'WEB_COMPUTE',
        buildSpec: [
          'version: 1',
          'applications:',
          '  - appRoot: frontend',
          '    frontend:',
          '      phases:',
          '        preBuild:',
          '          commands:',
          '            - npm ci || npm install',
          '        build:',
          '          commands:',
          '            - env | grep -e NEXT_PUBLIC_ >> .env.production || true',
          '            - npm run build',
          '      artifacts:',
          '        baseDirectory: .next',
          '        files:',
          '          - "**/*"',
          '      cache:',
          '        paths:',
          '          - node_modules/**/*',
          '          - .next/cache/**/*',
        ].join('\n'),
        environmentVariables: [
          { name: 'AMPLIFY_MONOREPO_APP_ROOT', value: 'frontend' },
          { name: 'NEXT_PUBLIC_AWS_REGION', value: this.region },
        ],
      });

      new amplify.CfnBranch(this, 'AmplifyMainBranch', {
        appId: amplifyApp.attrAppId,
        branchName: 'main',
        enableAutoBuild: true,
        stage: 'PRODUCTION',
        environmentVariables: [
          { name: 'AMPLIFY_MONOREPO_APP_ROOT', value: 'frontend' },
        ],
      });

      new cdk.CfnOutput(this, 'AmplifyAppId', {
        value: amplifyApp.attrAppId,
        exportName: `${this.stackName}-AmplifyAppId`,
      });

      new cdk.CfnOutput(this, 'AmplifyAppUrl', {
        value: `https://main.${amplifyApp.attrAppId}.amplifyapp.com`,
        exportName: `${this.stackName}-AmplifyAppUrl`,
      });

      // cdk-nag: Amplify uses default service permissions (no custom role)
    }
    // When no GitHub token/repo: stack is empty (allows local dev without Amplify).
  }
}
