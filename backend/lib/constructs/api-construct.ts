import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface ApiConstructProps {
  allowedOrigins: string[];
  userPool: cognito.IUserPool;
  uploadValidatorFn: lambda.IFunction;
  reportGeneratorFn: lambda.IFunction;
  programManagerFn: lambda.IFunction;
  stateMachine: sfn.IStateMachine;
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
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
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

    // Pipeline start: inline Lambda-backed integration that calls Step Functions
    // We use the upload-validator Lambda as a proxy to start execution (the actual
    // start-pipeline logic will be implemented in the Lambda). For now, wire it.
    // Actually, we create a direct AWS integration to start the state machine.
    const startExecutionRole = new iam.Role(this, 'StartExecutionRole', {
      assumedBy: new iam.ServicePrincipal('apigateway.amazonaws.com'),
    });
    props.stateMachine.grantStartExecution(startExecutionRole);

    const startPipelineIntegration = new apigateway.AwsIntegration({
      service: 'states',
      action: 'StartExecution',
      integrationHttpMethod: 'POST',
      options: {
        credentialsRole: startExecutionRole,
        requestTemplates: {
          'application/json': `{
  "stateMachineArn": "${props.stateMachine.stateMachineArn}",
  "input": "$util.escapeJavaScript($input.body)"
}`,
        },
        integrationResponses: [
          {
            statusCode: '200',
            responseParameters: {
              'method.response.header.Access-Control-Allow-Origin': `'${allowedOrigins[0] || '*'}'`,
            },
            responseTemplates: {
              'application/json': '{"executionArn": "$input.path(\'$.executionArn\')", "startDate": "$input.path(\'$.startDate\')"}',
            },
          },
          {
            selectionPattern: '4\\d{2}',
            statusCode: '400',
            responseParameters: {
              'method.response.header.Access-Control-Allow-Origin': `'${allowedOrigins[0] || '*'}'`,
            },
          },
          {
            selectionPattern: '5\\d{2}',
            statusCode: '500',
            responseParameters: {
              'method.response.header.Access-Control-Allow-Origin': `'${allowedOrigins[0] || '*'}'`,
            },
          },
        ],
      },
    });

    // --- Routes ---

    // POST /upload
    const uploadResource = this.api.root.addResource('upload');
    uploadResource.addMethod('POST', uploadIntegration, cognitoAuth);

    // GET /status/{assessmentId}
    const statusResource = this.api.root.addResource('status');
    const assessmentIdResource = statusResource.addResource('{assessmentId}');
    assessmentIdResource.addMethod('GET', uploadIntegration, cognitoAuth);

    // GET /reports — every program report (filter with ?programId=&location=)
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
    programReportsResource.addMethod('POST', reportIntegration, cognitoAuth);
    programReportsResource.addResource('{reportId}').addMethod('GET', reportIntegration, cognitoAuth);

    // POST /programs/{programId}/batches/{batchId}/complete — upload batch closed by the browser
    programIdResource.addResource('batches')
      .addResource('{batchId}')
      .addResource('complete')
      .addMethod('POST', reportIntegration, cognitoAuth);

    // GET /recordings/{recordingId}/transcript, GET /recordings/{recordingId}/analysis
    const recordingIdResource = this.api.root.addResource('recordings').addResource('{recordingId}');
    recordingIdResource.addResource('transcript').addMethod('GET', programIntegration, cognitoAuth);
    recordingIdResource.addResource('analysis').addMethod('GET', programIntegration, cognitoAuth);

    // POST /pipeline/start
    const pipelineResource = this.api.root.addResource('pipeline');
    const startResource = pipelineResource.addResource('start');
    startResource.addMethod('POST', startPipelineIntegration, {
      ...cognitoAuth,
      methodResponses: [
        {
          statusCode: '200',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
        {
          statusCode: '400',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
        {
          statusCode: '500',
          responseParameters: {
            'method.response.header.Access-Control-Allow-Origin': true,
          },
        },
      ],
    });

    this.apiUrl = this.api.url;
  }
}
