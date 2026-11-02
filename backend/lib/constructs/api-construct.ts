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
  stateMachine: sfn.IStateMachine;
}

/**
 * API construct: REST API with Cognito authorizer, CORS, access logging.
 * Routes: POST /upload, GET /status/{assessmentId}, GET /reports,
 *         GET /reports/{reportId}, POST /pipeline/start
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

    // --- Cognito Authorizer ---
    const authorizer = new apigateway.CognitoUserPoolsAuthorizer(this, 'CognitoAuthorizer', {
      cognitoUserPools: [props.userPool],
    });

    const authMethodOptions: apigateway.MethodOptions = {
      authorizer,
      authorizationType: apigateway.AuthorizationType.COGNITO,
    };

    // --- Integrations ---
    const uploadIntegration = new apigateway.LambdaIntegration(props.uploadValidatorFn);
    const reportIntegration = new apigateway.LambdaIntegration(props.reportGeneratorFn);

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
    uploadResource.addMethod('POST', uploadIntegration, authMethodOptions);

    // GET /status/{assessmentId} — uses upload-validator for now (status check stub)
    const statusResource = this.api.root.addResource('status');
    const assessmentIdResource = statusResource.addResource('{assessmentId}');
    assessmentIdResource.addMethod('GET', uploadIntegration, authMethodOptions);

    // GET /reports
    const reportsResource = this.api.root.addResource('reports');
    reportsResource.addMethod('GET', reportIntegration, authMethodOptions);

    // GET /reports/{reportId}
    const reportIdResource = reportsResource.addResource('{reportId}');
    reportIdResource.addMethod('GET', reportIntegration, authMethodOptions);

    // POST /pipeline/start
    const pipelineResource = this.api.root.addResource('pipeline');
    const startResource = pipelineResource.addResource('start');
    startResource.addMethod('POST', startPipelineIntegration, {
      ...authMethodOptions,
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
