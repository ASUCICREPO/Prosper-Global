import { Duration } from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';

export interface PipelineConstructProps {
  uploadValidatorFn: lambda.IFunction;
  transcribeStarterFn: lambda.IFunction;
  transcribeHandlerFn: lambda.IFunction;
  translatorFn: lambda.IFunction;
  redactorFn: lambda.IFunction;
  extractorFn: lambda.IFunction;
  aggregatorFn: lambda.IFunction;
  reportGeneratorFn: lambda.IFunction;
  notifierFn: lambda.IFunction;
}

/**
 * Pipeline construct: Step Functions state machine orchestrating the full
 * ACoRN assessment pipeline.
 *
 * Chain: Upload → Transcribe Start → Transcribe Handle → Translate →
 *        Redact → Extract → Aggregate → Report → Notify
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

    // --- Step definitions ---
    const uploadValidate = new tasks.LambdaInvoke(this, 'UploadValidate', {
      lambdaFunction: props.uploadValidatorFn,
      outputPath: '$.Payload',
    });
    uploadValidate.addRetry(retryConfig);
    uploadValidate.addCatch(failState, catchConfig);

    const transcribeStart = new tasks.LambdaInvoke(this, 'TranscribeStart', {
      lambdaFunction: props.transcribeStarterFn,
      outputPath: '$.Payload',
    });
    transcribeStart.addRetry(retryConfig);
    transcribeStart.addCatch(failState, catchConfig);

    const transcribeHandle = new tasks.LambdaInvoke(this, 'TranscribeHandle', {
      lambdaFunction: props.transcribeHandlerFn,
      outputPath: '$.Payload',
    });
    transcribeHandle.addRetry(retryConfig);
    transcribeHandle.addCatch(failState, catchConfig);

    const translate = new tasks.LambdaInvoke(this, 'Translate', {
      lambdaFunction: props.translatorFn,
      outputPath: '$.Payload',
    });
    translate.addRetry(retryConfig);
    translate.addCatch(failState, catchConfig);

    const redact = new tasks.LambdaInvoke(this, 'Redact', {
      lambdaFunction: props.redactorFn,
      outputPath: '$.Payload',
    });
    redact.addRetry(retryConfig);
    redact.addCatch(failState, catchConfig);

    const extract = new tasks.LambdaInvoke(this, 'Extract', {
      lambdaFunction: props.extractorFn,
      outputPath: '$.Payload',
    });
    extract.addRetry(retryConfig);
    extract.addCatch(failState, catchConfig);

    const aggregate = new tasks.LambdaInvoke(this, 'Aggregate', {
      lambdaFunction: props.aggregatorFn,
      outputPath: '$.Payload',
    });
    aggregate.addRetry(retryConfig);
    aggregate.addCatch(failState, catchConfig);

    const reportGenerate = new tasks.LambdaInvoke(this, 'ReportGenerate', {
      lambdaFunction: props.reportGeneratorFn,
      outputPath: '$.Payload',
    });
    reportGenerate.addRetry(retryConfig);
    reportGenerate.addCatch(failState, catchConfig);

    const notify = new tasks.LambdaInvoke(this, 'Notify', {
      lambdaFunction: props.notifierFn,
      outputPath: '$.Payload',
    });
    notify.addRetry(retryConfig);
    notify.addCatch(failState, catchConfig);

    // --- Chain ---
    const definition = uploadValidate
      .next(transcribeStart)
      .next(transcribeHandle)
      .next(translate)
      .next(redact)
      .next(extract)
      .next(aggregate)
      .next(reportGenerate)
      .next(notify);

    this.stateMachine = new sfn.StateMachine(this, 'AcornPipeline', {
      definitionBody: sfn.DefinitionBody.fromChainable(definition),
      timeout: Duration.hours(2),
      tracingEnabled: true,
    });
  }
}
