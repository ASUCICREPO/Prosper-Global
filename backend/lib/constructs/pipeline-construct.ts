import { Duration } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';

export interface PipelineConstructProps {
  transcribeStarterFn: lambda.IFunction;
  transcribeHandlerFn: lambda.IFunction;
  translatorFn: lambda.IFunction;
  redactorFn: lambda.IFunction;
  extractorFn: lambda.IFunction;
  reportGeneratorFn: lambda.IFunction;
  notifierFn: lambda.IFunction;
  /** Assessments table: used to mark an assessment 'failed' when a step fails */
  assessmentsTableName?: string;
  assessmentsTableArn?: string;
  /** KMS key encrypting the assessments table */
  kmsKeyArn?: string;
}

/**
 * Pipeline construct: Step Functions state machine orchestrating the full
 * ACoRN assessment pipeline.
 *
 * Chain: TranscribeStart -> (Wait -> TranscribeHandle)* -> Translate ->
 *        Redact -> Extract -> ReportGenerate (batch finished → one report version) -> Notify
 * Any step failing after retries -> MarkAssessmentFailed -> BatchFinishFailed -> PipelineFailed
 *
 * Decision: Step Functions orchestration with a Lambda per stage | each stage is
 *   independently retryable and visible in the execution history; transcription is
 *   polled with a Wait state so no Lambda sits idle (or times out) waiting.
 */
export class PipelineConstruct extends Construct {
  public readonly stateMachine: sfn.StateMachine;

  constructor(scope: Construct, id: string, props: PipelineConstructProps) {
    super(scope, id);

    const retryConfig: sfn.RetryProps = {
      errors: ['States.TaskFailed', 'Lambda.ServiceException', 'Lambda.SdkClientException'],
      maxAttempts: 3,
      backoffRate: 2,
      interval: Duration.seconds(1),
    };

    const failState = new sfn.Fail(this, 'PipelineFailed', {
      error: 'PipelineError',
      cause: 'A step in the ACoRN pipeline failed after retries.',
    });

    const catchConfig: sfn.CatchProps = {
      errors: ['States.ALL'],
      resultPath: '$.error',
    };

    // Decision: Direct DynamoDB SDK integration (no Lambda) to record failures | the UI
    //   needs to know where a run stopped; failedAfterStatus keeps the last good status so
    //   /status can mark the next stage 'failed'. Its own catch never masks the original error.
    let onFailure: sfn.IChainable = failState;
    if (props.assessmentsTableName && props.assessmentsTableArn) {
      const markFailed = new tasks.CallAwsService(this, 'MarkAssessmentFailed', {
        service: 'dynamodb',
        action: 'updateItem',
        parameters: {
          TableName: props.assessmentsTableName,
          Key: {
            assessmentId: { S: sfn.JsonPath.stringAt('$$.Execution.Input.assessmentId') },
          },
          UpdateExpression:
            'SET failedAfterStatus = if_not_exists(#s, :uploaded), #s = :failed, failedError = :err, failedAt = :at',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: {
            ':failed': { S: 'failed' },
            ':uploaded': { S: 'uploaded' },
            ':err': { S: sfn.JsonPath.stringAt('$.error.Error') },
            ':at': { S: sfn.JsonPath.stringAt('$$.State.EnteredTime') },
          },
        },
        iamResources: [props.assessmentsTableArn],
        iamAction: 'dynamodb:UpdateItem',
        additionalIamStatements: props.kmsKeyArn
          ? [new iam.PolicyStatement({
            actions: ['kms:Decrypt', 'kms:Encrypt', 'kms:GenerateDataKey'],
            resources: [props.kmsKeyArn],
          })]
          : undefined,
        resultPath: sfn.JsonPath.DISCARD,
      });
      // A failed recording still finishes its upload batch, so the batch report isn't
      // left waiting for it (the report notes which files failed).
      const batchFinishFailed = new tasks.LambdaInvoke(this, 'BatchFinishFailed', {
        lambdaFunction: props.reportGeneratorFn,
        payload: sfn.TaskInput.fromObject({
          assessmentId: sfn.JsonPath.stringAt('$$.Execution.Input.assessmentId'),
          outcome: 'failed',
        }),
        resultPath: sfn.JsonPath.DISCARD,
      });
      batchFinishFailed.addRetry(retryConfig);

      // Never let the bookkeeping steps mask the original failure
      markFailed.addCatch(batchFinishFailed, { errors: ['States.ALL'], resultPath: sfn.JsonPath.DISCARD });
      batchFinishFailed.addCatch(failState, { errors: ['States.ALL'], resultPath: sfn.JsonPath.DISCARD });
      markFailed.next(batchFinishFailed);
      batchFinishFailed.next(failState);
      onFailure = markFailed;
    }

    // --- Step definitions ---
    // No Upload step: the browser uploads via a presigned URL before the pipeline starts

    const transcribeStart = new tasks.LambdaInvoke(this, 'TranscribeStart', {
      lambdaFunction: props.transcribeStarterFn,
      outputPath: '$.Payload',
    });
    transcribeStart.addRetry(retryConfig);
    transcribeStart.addCatch(onFailure, catchConfig);

    const transcribeHandle = new tasks.LambdaInvoke(this, 'TranscribeHandle', {
      lambdaFunction: props.transcribeHandlerFn,
      outputPath: '$.Payload',
    });
    transcribeHandle.addRetry(retryConfig);
    transcribeHandle.addCatch(onFailure, catchConfig);

    const translate = new tasks.LambdaInvoke(this, 'Translate', {
      lambdaFunction: props.translatorFn,
      outputPath: '$.Payload',
    });
    translate.addRetry(retryConfig);
    translate.addCatch(onFailure, catchConfig);

    const redact = new tasks.LambdaInvoke(this, 'Redact', {
      lambdaFunction: props.redactorFn,
      outputPath: '$.Payload',
    });
    redact.addRetry(retryConfig);
    redact.addCatch(onFailure, catchConfig);

    const extract = new tasks.LambdaInvoke(this, 'Extract', {
      lambdaFunction: props.extractorFn,
      outputPath: '$.Payload',
    });
    extract.addRetry(retryConfig);
    extract.addCatch(onFailure, catchConfig);

    // Counts the recording as finished in its upload batch; the last one in the batch
    // generates one new version of the program-wide report
    const reportGenerate = new tasks.LambdaInvoke(this, 'ReportGenerate', {
      lambdaFunction: props.reportGeneratorFn,
      outputPath: '$.Payload',
    });
    reportGenerate.addRetry(retryConfig);
    reportGenerate.addCatch(onFailure, catchConfig);

    const notify = new tasks.LambdaInvoke(this, 'Notify', {
      lambdaFunction: props.notifierFn,
      outputPath: '$.Payload',
    });
    notify.addRetry(retryConfig);
    notify.addCatch(onFailure, catchConfig);

    const waitForTranscription = new sfn.Wait(this, 'WaitForTranscription', {
      time: sfn.WaitTime.duration(Duration.seconds(15)),
    });
    waitForTranscription.next(transcribeHandle);
    const transcriptionComplete = new sfn.Choice(this, 'TranscriptionComplete');
    transcriptionComplete
      .when(sfn.Condition.stringEquals('$.status', 'transcribing'), waitForTranscription)
      .otherwise(translate);
    transcribeHandle.next(transcriptionComplete);

    // --- Chain ---
    const definition = transcribeStart
      .next(waitForTranscription);
    translate
      .next(redact)
      .next(extract)
      .next(reportGenerate)
      .next(notify);

    // Decision: ALL-level execution logging to its own log group | failed runs are otherwise
    //   hard to debug — ALL captures state entry/exit, not just errors, at a cost that's
    //   negligible next to the Lambdas it orchestrates.
    const executionLogGroup = new logs.LogGroup(this, 'PipelineLogs', {
      retention: logs.RetentionDays.THREE_MONTHS,
    });

    this.stateMachine = new sfn.StateMachine(this, 'AcornPipeline', {
      definitionBody: sfn.DefinitionBody.fromChainable(definition),
      timeout: Duration.hours(4),
      tracingEnabled: true,
      logs: {
        destination: executionLogGroup,
        level: sfn.LogLevel.ALL,
        includeExecutionData: true,
      },
    });
  }
}
