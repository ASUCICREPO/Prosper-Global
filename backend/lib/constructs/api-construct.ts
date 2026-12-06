import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';

export interface ApiConstructProps {
  allowedOrigins: string[];
  userPool: cognito.IUserPool;
  uploadValidatorFn: lambda.IFunction;
  reportGeneratorFn: lambda.IFunction;
  programManagerFn: lambda.IFunction;
}

/**
 * API construct: REST API with CORS and access logging.
 * Routes:
 *   POST /upload                                   presigned upload URL (recording in a program)
 *   GET  /status/{assessmentId}                    recording status
 *   POST /pipeline/start                           start processing a recording
 *   GET  /programs                                 list programs (created by tagged uploads)
 *   GET  /programs/{programId}                     program + recordings
 *   GET|POST /programs/{programId}/reports         list / generate report versions
 *   GET  /programs/{programId}/reports/{reportId}  report HTML
 *   POST /programs/{programId}/reports/{reportId}/retry  rebuild a failed version
 *   POST /programs/{programId}/batches/{batchId}/complete  fix how many recordings an upload batch has
 *   GET  /reports                                  all program reports (filters via query)
 *   GET  /recordings/{recordingId}/transcript      redacted transcript
 *   GET  /recordings/{recordingId}/analysis        per-recording analysis (read-only)
 */
export class ApiConstruct extends Construct {
  public readonly apiUrl: string;
  public readonly api: apigateway.RestApi;

  constructor(scope: Construct, id: string, props: ApiConstructProps) {
    super(scope, id);

    const { allowedOrigins } = props;

    // --- Access log group ---
    const apiAccessLogGroup = new logs.LogGroup(this, 'ApiAccessLogs', {
      retention: logs.RetentionDays.THREE_MONTHS,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // --- Account-level API Gateway CloudWatch role (required once per account/region) ---
    // Decision: provision this via CDK, not a manual console step | the stage-level execution
    //   and access logging configured below (loggingLevel, accessLogDestination) needs API
    //   Gateway's account settings to have a CloudWatch Logs role ARN registered. A brand-new
    //   AWS account has none, and stage creation then fails with "CloudWatch Logs role ARN must
    //   be set in account settings". This resource sets it automatically, once, so a deploy into
    //   any client account works without a manual prerequisite step.
    const apiGatewayCloudWatchRole = new iam.Role(this, 'ApiGatewayCloudWatchRole', {
      assumedBy: new iam.ServicePrincipal('apigateway.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonAPIGatewayPushToCloudWatchLogs'),
      ],
    });
    const apiGatewayAccount = new apigateway.CfnAccount(this, 'ApiGatewayAccount', {
      cloudWatchRoleArn: apiGatewayCloudWatchRole.roleArn,
    });

    // --- REST API ---
    this.api = new apigateway.RestApi(this, 'AcornApi', {
      restApiName: 'ACoRN API',
      description: 'ACoRN humanitarian pipeline API — upload, status, reports, pipeline control',
      deployOptions: {
        stageName: 'prod',
        loggingLevel: apigateway.MethodLoggingLevel.INFO,
        tracingEnabled: true,
        throttlingRateLimit: 50,
        throttlingBurstLimit: 100,
        accessLogDestination: new apigateway.LogGroupLogDestination(apiAccessLogGroup),
        accessLogFormat: apigateway.AccessLogFormat.jsonWithStandardFields({
          caller: false,
          httpMethod: true,
          ip: true,
          protocol: true,
          requestTime: true,
          resourcePath: true,
          responseLength: true,
          status: true,
          user: true,
        }),
      },
      defaultCorsPreflightOptions: {
        allowOrigins: allowedOrigins,
        allowMethods: apigateway.Cors.ALL_METHODS,
        allowHeaders: ['Content-Type', 'Authorization', 'X-Amz-Date', 'X-Api-Key', 'X-Amz-Security-Token'],
      },
    });
    // The stage's logging config needs the account-level CloudWatch role to exist first.
    this.api.node.addDependency(apiGatewayAccount);

    // --- Cognito authorizer on every route ---
    // Decision: Cognito User Pool authorizer (ID token in Authorization header) | gives each
    //   Lambda verified claims (sub, email, name) so uploads and generated reports are
    //   attributed to the signed-in user. CORS preflight (OPTIONS) stays unauthenticated.
    const authorizer = new apigateway.CognitoUserPoolsAuthorizer(this, 'CognitoAuthorizer', {
      cognitoUserPools: [props.userPool],
      identitySource: 'method.request.header.Authorization',
    });
    const cognitoAuth: apigateway.MethodOptions = {
      authorizer,
      authorizationType: apigateway.AuthorizationType.COGNITO,
    };

    // Decision: Require a non-empty body on POSTs at the gateway | every POST Lambda already
    //   parses and validates its JSON body (parse_json_body / _validation_error in
    //   upload-validator, report-generator); this request validator rejects a missing body
    //   before it reaches Lambda, without duplicating the per-field rules already enforced
    //   there.
    const bodyRequired = new apigateway.RequestValidator(this, 'BodyRequiredValidator', {
      restApi: this.api,
      validateRequestBody: true,
      validateRequestParameters: true,
    });
    const cognitoAuthWithBody: apigateway.MethodOptions = {
      ...cognitoAuth,
      requestValidator: bodyRequired,
    };

    // Authorizer rejections (401/403) and other gateway errors need CORS headers too,
    // otherwise the browser reports a CORS failure instead of "please sign in".
    for (const [id, type] of [
      ['Default4xx', apigateway.ResponseType.DEFAULT_4XX],
      ['Default5xx', apigateway.ResponseType.DEFAULT_5XX],
    ] as const) {
      this.api.addGatewayResponse(id, {
        type,
        responseHeaders: {
          'Access-Control-Allow-Origin': 'method.request.header.origin',
          'Access-Control-Allow-Headers': "'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token'",
          'Vary': "'Origin'",
        },
      });
    }

    // --- Integrations ---
    const uploadIntegration = new apigateway.LambdaIntegration(props.uploadValidatorFn);
    const reportIntegration = new apigateway.LambdaIntegration(props.reportGeneratorFn);
    const programIntegration = new apigateway.LambdaIntegration(props.programManagerFn);

    // --- Routes ---

    // POST /upload
    const uploadResource = this.api.root.addResource('upload');
    uploadResource.addMethod('POST', uploadIntegration, cognitoAuthWithBody);

    // GET /status/{assessmentId}
    const statusResource = this.api.root.addResource('status');
    const assessmentIdResource = statusResource.addResource('{assessmentId}');
    assessmentIdResource.addMethod('GET', uploadIntegration, cognitoAuth);

    // GET /reports — every program report (filter with ?programId=)
    const reportsResource = this.api.root.addResource('reports');
    reportsResource.addMethod('GET', reportIntegration, cognitoAuth);

    // /programs
    const programsResource = this.api.root.addResource('programs');
    // Programs are created implicitly by uploads tagged with a new program name
    programsResource.addMethod('GET', programIntegration, cognitoAuth);

    // /programs/{programId}
    const programIdResource = programsResource.addResource('{programId}');
    programIdResource.addMethod('GET', programIntegration, cognitoAuth);

    // /programs/{programId}/reports[/{reportId}]
    const programReportsResource = programIdResource.addResource('reports');
    programReportsResource.addMethod('GET', reportIntegration, cognitoAuth);
    programReportsResource.addMethod('POST', reportIntegration, cognitoAuthWithBody);
    const reportIdResource = programReportsResource.addResource('{reportId}');
    reportIdResource.addMethod('GET', reportIntegration, cognitoAuth);
    // POST /programs/{programId}/reports/{reportId}/retry — rebuild a failed version in place
    // (no body required: the client sends `{}`)
    reportIdResource.addResource('retry').addMethod('POST', reportIntegration, cognitoAuth);

    // POST /programs/{programId}/batches/{batchId}/complete — upload batch closed by the browser
    programIdResource.addResource('batches')
      .addResource('{batchId}')
      .addResource('complete')
      .addMethod('POST', reportIntegration, cognitoAuthWithBody);

    // GET /recordings/{recordingId}/transcript, GET /recordings/{recordingId}/analysis
    const recordingIdResource = this.api.root.addResource('recordings').addResource('{recordingId}');
    recordingIdResource.addResource('transcript').addMethod('GET', programIntegration, cognitoAuth);
    recordingIdResource.addResource('analysis').addMethod('GET', programIntegration, cognitoAuth);

    // POST /pipeline/start — via the upload Lambda: CORS allow-list + idempotent start
    this.api.root.addResource('pipeline').addResource('start').addMethod('POST', uploadIntegration, cognitoAuthWithBody);

    this.apiUrl = this.api.url;
  }
}
