import * as cdk from 'aws-cdk-lib';
import { Aspects, Fn, Stack } from 'aws-cdk-lib';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';

export interface AcornHostingStackProps extends cdk.StackProps {
  coreStackName: string;
}

/** Git branch Amplify builds and serves (context `amplifyBranch`, default main). */
export function amplifyBranchName(scope: Construct): string {
  return (scope.node.tryGetContext('amplifyBranch') as string | undefined) || 'main';
}

/**
 * AcornHostingStack — hosting for the statically exported frontend (next build → out/).
 *
 * 1. S3 + CloudFront site (always): a private bucket behind CloudFront (Origin Access
 *    Control). Files are uploaded by scripts/deploy-frontend.sh.
 * 2. Amplify app (only with context githubRepo): builds from GitHub on every push.
 *
 * Decision: S3 + CloudFront as the test link | Amplify builds fail inside AWS for this
 *   account ("Unable to assume specified IAM Role" with any role, or none); the static
 *   export runs unchanged on either host and in the client's account.
 * Decision: App gated on githubRepo, not githubToken | the GitHub token is a create-only
 *   input — Amplify uses it once to install its GitHub App on the repo and does not store
 *   it. Gating on the token would delete the live app on every token-less redeploy.
 * Decision: NEXT_PUBLIC_API_URL is set by AcornApiStack | this stack deploys before the
 *   API, so ApiStack replaces the app's env vars (with the API URL) and starts the build.
 */
export class AcornHostingStack extends Stack {
  constructor(scope: Construct, id: string, props: AcornHostingStackProps) {
    super(scope, id, props);

    Aspects.of(this).add(new AwsSolutionsChecks({ verbose: true }));

    const { coreStackName } = props;

    // =========================================================================
    // S3 + CloudFront static site
    // =========================================================================
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: false,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // trailingSlash export: /programs/view/ → /programs/view/index.html (query string kept)
    const indexRewrite = new cloudfront.Function(this, 'IndexRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline([
        'function handler(event) {',
        '  var req = event.request;',
        "  if (req.uri.endsWith('/')) req.uri += 'index.html';",
        "  else if (!req.uri.split('/').pop().includes('.')) req.uri += '/index.html';",
        '  return req;',
        '}',
      ].join('\n')),
    });

    const distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      comment: 'ACoRN frontend',
      defaultRootObject: 'index.html',
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        functionAssociations: [{ function: indexRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 404, responsePagePath: '/404.html', ttl: cdk.Duration.minutes(1) },
        { httpStatus: 404, responseHttpStatus: 404, responsePagePath: '/404.html', ttl: cdk.Duration.minutes(1) },
      ],
    });

    new cdk.CfnOutput(this, 'SiteBucketName', { value: siteBucket.bucketName });
    new cdk.CfnOutput(this, 'SiteDistributionId', { value: distribution.distributionId });
    new cdk.CfnOutput(this, 'SiteUrl', {
      value: `https://${distribution.distributionDomainName}`,
      exportName: `${this.stackName}-SiteUrl`,
    });

    NagSuppressions.addResourceSuppressions(siteBucket, [{
      id: 'AwsSolutions-S1',
      reason: 'Static frontend assets only (no user data); reads are logged by CloudFront standard metrics. Server access logs add cost without audit value here.',
    }], true);
    NagSuppressions.addResourceSuppressions(distribution, [
      { id: 'AwsSolutions-CFR1', reason: 'Humanitarian field teams sign in from many countries; access is restricted by Cognito, not geography.' },
      { id: 'AwsSolutions-CFR2', reason: 'Serves static files only; every data request goes to API Gateway behind a Cognito authorizer. WAF can be added for the client production account.' },
      { id: 'AwsSolutions-CFR3', reason: 'Static assets only; standard logging needs an ACL-enabled bucket. Enable for the client production account if required.' },
      { id: 'AwsSolutions-CFR4', reason: 'Uses the default *.cloudfront.net certificate, which CloudFront pins to TLSv1; minimumProtocolVersion TLS 1.2 applies once a custom domain is attached.' },
    ], true);
    // CDK-vended singleton Lambdas: autoDeleteObjects custom resource provider
    NagSuppressions.addStackSuppressions(this, [
      { id: 'AwsSolutions-IAM4', reason: 'CDK-vended custom-resource Lambdas (S3 auto-delete) use AWSLambdaBasicExecutionRole for their own CloudWatch logs only.', appliesTo: ['Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole'] },
      { id: 'AwsSolutions-L1', reason: 'Runtime of the CDK-vended custom-resource provider Lambda is managed by aws-cdk-lib.' },
    ]);

    // =========================================================================
    // Amplify app (optional — builds from GitHub)
    // =========================================================================
    const githubToken = this.node.tryGetContext('githubToken') as string | undefined;
    const githubRepo = this.node.tryGetContext('githubRepo') as string | undefined;
    if (!githubRepo) return;

    const [githubOwner, repoName] = githubRepo.split('/');
    const branchName = amplifyBranchName(this);

    // Amplify service role — regional + global principals are both required for WEB_COMPUTE
    const amplifyServiceRole = new iam.Role(this, 'AmplifyServiceRole', {
      assumedBy: new iam.CompositePrincipal(
        new iam.ServicePrincipal('amplify.amazonaws.com'),
        new iam.ServicePrincipal(`amplify.${this.region}.amazonaws.com`),
      ),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('AdministratorAccess-Amplify')],
    });

    const amplifyApp = new amplify.CfnApp(this, 'AmplifyApp', {
      name: 'acorn-frontend',
      repository: `https://github.com/${githubOwner}/${repoName}`,
      ...(githubToken ? { accessToken: githubToken } : {}),
      iamServiceRole: amplifyServiceRole.roleArn,
      platform: 'WEB', // static export — no SSR compute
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
        // Write Amplify-injected NEXT_PUBLIC_* vars to .env.production so next build inlines them
        '            - env | grep -e NEXT_PUBLIC_ >> .env.production || true',
        '            - npm run build',
        '      artifacts:',
        '        baseDirectory: out',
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
        { name: 'NEXT_PUBLIC_USER_POOL_ID', value: Fn.importValue(`${coreStackName}-UserPoolId`) },
        { name: 'NEXT_PUBLIC_USER_POOL_CLIENT_ID', value: Fn.importValue(`${coreStackName}-UserPoolClientId`) },
        { name: 'NEXT_PUBLIC_IDENTITY_POOL_ID', value: Fn.importValue(`${coreStackName}-IdentityPoolId`) },
      ],
    });

    new amplify.CfnBranch(this, 'AmplifyMainBranch', {
      appId: amplifyApp.attrAppId,
      branchName,
      enableAutoBuild: true,
      stage: 'PRODUCTION',
      environmentVariables: [{ name: 'AMPLIFY_MONOREPO_APP_ROOT', value: 'frontend' }],
    });

    // Amplify subdomains are the branch name lower-cased with non-alphanumerics replaced by '-'
    const branchSlug = branchName.toLowerCase().replace(/[^a-z0-9]/g, '-');
    new cdk.CfnOutput(this, 'AmplifyAppId', {
      value: amplifyApp.attrAppId,
      exportName: `${this.stackName}-AmplifyAppId`,
    });
    new cdk.CfnOutput(this, 'AmplifyAppUrl', {
      value: `https://${branchSlug}.${amplifyApp.attrAppId}.amplifyapp.com`,
      exportName: `${this.stackName}-AmplifyAppUrl`,
    });

    NagSuppressions.addResourceSuppressions(amplifyServiceRole, [{
      id: 'AwsSolutions-IAM4',
      reason: 'AdministratorAccess-Amplify is the AWS-recommended managed policy for Amplify service roles — required for SSR compute, build and deploy',
      appliesTo: ['Policy::arn:<AWS::Partition>:iam::aws:policy/AdministratorAccess-Amplify'],
    }], true);
  }
}
