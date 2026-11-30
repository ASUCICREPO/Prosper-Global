import * as cdk from 'aws-cdk-lib';
import { Aspects, Stack } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';

/**
 * AcornHostingStack — the website: the statically exported frontend (next build → out/) in a
 * private S3 bucket behind CloudFront (Origin Access Control). Files are uploaded by
 * scripts/deploy-frontend.sh.
 *
 * Decision: S3 + CloudFront, not Amplify Hosting | Amplify builds failed in the development
 *   account ("Unable to assume specified IAM Role"); static files on S3 + CloudFront need no
 *   build service and work the same in the client's account.
 */
export class AcornHostingStack extends Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    Aspects.of(this).add(new AwsSolutionsChecks({ verbose: true }));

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
  }
}
