import * as cdk from 'aws-cdk-lib';
import { Aspects, Duration, Fn, Stack } from 'aws-cdk-lib';
import * as appscaling from 'aws-cdk-lib/aws-applicationautoscaling';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as sagemaker from 'aws-cdk-lib/aws-sagemaker';
import { Construct } from 'constructs';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';

export interface AcornWhisperStackProps extends cdk.StackProps {
  coreStackName: string;
}

/** Shared with AcornApiStack (the pipeline calls the endpoint by name; no stack dependency). */
export const WHISPER_ENDPOINT_NAME = 'acorn-whisper';
/** S3 prefix (under work/, so it expires with the other un-redacted files). */
export const WHISPER_PREFIX = 'work/whisper';

/** Where scripts/upload-whisper-model.sh puts the model files. */
export const WHISPER_MODEL_PREFIX = 'models/whisper-large-v3';

const VARIANT = 'AllTraffic';
const IMAGE_ACCOUNT = '763104351884'; // AWS Deep Learning Containers
const IMAGE_REPOSITORY = 'whisperx';
const IMAGE_TAG = '3.8.6-cu128-amzn2023-sagemaker-20261117';

/**
 * AcornWhisperStack — second speech-to-text engine (WhisperX) for recordings Amazon
 * Transcribe can't handle. Optional: without it the pipeline still runs and simply stops
 * such recordings with a reason.
 *
 * Decision: a SageMaker asynchronous endpoint that scales to zero | it is needed rarely, long
 *   recordings exceed the 60 s limit of normal endpoints, and an idle GPU would cost money
 *   every hour. The first recording after a pause waits ~10 minutes for the GPU to start.
 * Decision: its own stack | a GPU shortage must never block or roll back the API.
 * Decision: network isolation, model from our own bucket | interview audio can't leave the
 *   container. The image would otherwise download its model from the internet at startup, so
 *   run scripts/upload-whisper-model.sh once before the first deployment.
 * Decision: no speaker detection here | its language models are downloads too; the speaker
 *   labels of Amazon Transcribe are used instead (they don't depend on the language).
 */
export class AcornWhisperStack extends Stack {
  constructor(scope: Construct, id: string, props: AcornWhisperStackProps) {
    super(scope, id, props);
    Aspects.of(this).add(new AwsSolutionsChecks({ verbose: true }));

    const bucketName = Fn.importValue(`${props.coreStackName}-DataBucketName`);
    const bucketArn = Fn.importValue(`${props.coreStackName}-DataBucketArn`);

    const role = new iam.Role(this, 'WhisperRole', {
      assumedBy: new iam.ServicePrincipal('sagemaker.amazonaws.com'),
      description: 'WhisperX endpoint: pull the AWS image, read audio requests and write transcripts',
    });
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${bucketArn}/${WHISPER_PREFIX}/input/*`, `${bucketArn}/${WHISPER_MODEL_PREFIX}/*`],
    }));
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject', 's3:GetObject', 's3:AbortMultipartUpload'],
      resources: [`${bucketArn}/${WHISPER_PREFIX}/output/*`, `${bucketArn}/${WHISPER_PREFIX}/failure/*`],
    }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ['s3:ListBucket', 's3:GetBucketLocation'], resources: [bucketArn] }));
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['ecr:BatchGetImage', 'ecr:GetDownloadUrlForLayer', 'ecr:BatchCheckLayerAvailability'],
      resources: [`arn:${this.partition}:ecr:${this.region}:${IMAGE_ACCOUNT}:repository/${IMAGE_REPOSITORY}`],
    }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ['ecr:GetAuthorizationToken'], resources: ['*'] }));
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents', 'logs:DescribeLogStreams'],
      resources: [`arn:${this.partition}:logs:${this.region}:${this.account}:log-group:/aws/sagemaker/Endpoints/${WHISPER_ENDPOINT_NAME}*`],
    }));
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['cloudwatch:PutMetricData'],
      resources: ['*'],
      conditions: { StringLike: { 'cloudwatch:namespace': ['AWS/SageMaker', '/aws/sagemaker/*'] } },
    }));

    const model = new sagemaker.CfnModel(this, 'WhisperModel', {
      executionRoleArn: role.roleArn,
      enableNetworkIsolation: true,
      primaryContainer: {
        image: `${IMAGE_ACCOUNT}.dkr.ecr.${this.region}.${this.urlSuffix}/${IMAGE_REPOSITORY}:${IMAGE_TAG}`,
        modelDataSource: {
          s3DataSource: {
            s3Uri: `s3://${bucketName}/${WHISPER_MODEL_PREFIX}/`,
            s3DataType: 'S3Prefix',
            compressionType: 'None',
          },
        },
        environment: {
          HF_HUB_OFFLINE: '1',
          WHISPERX_CHUNK_SIZE: '10', // seconds: short segments, so each usually has one speaker
          WHISPERX_MAX_UPLOAD_BYTES: String(500 * 1024 * 1024),
        },
      },
    });
    model.node.addDependency(role);

    const config = new sagemaker.CfnEndpointConfig(this, 'WhisperEndpointConfig', {
      productionVariants: [{
        variantName: VARIANT,
        modelName: model.attrModelName,
        initialInstanceCount: 1,
        instanceType: 'ml.g4dn.xlarge',
        // Without this AMI the CUDA 12.8 image fails to start (AWS WhisperX guide)
        inferenceAmiVersion: 'al2-ami-sagemaker-inference-gpu-3-1',
        containerStartupHealthCheckTimeoutInSeconds: 1200,
      }],
      asyncInferenceConfig: {
        outputConfig: {
          s3OutputPath: `s3://${bucketName}/${WHISPER_PREFIX}/output/`,
          s3FailurePath: `s3://${bucketName}/${WHISPER_PREFIX}/failure/`,
        },
        clientConfig: { maxConcurrentInvocationsPerInstance: 1 }, // the container takes one request at a time
      },
    });

    const endpoint = new sagemaker.CfnEndpoint(this, 'WhisperEndpoint', {
      endpointName: WHISPER_ENDPOINT_NAME,
      endpointConfigName: config.attrEndpointConfigName,
    });

    // --- Scale to zero when idle, back up on the first request ---
    const target = new appscaling.ScalableTarget(this, 'WhisperScaling', {
      serviceNamespace: appscaling.ServiceNamespace.SAGEMAKER,
      resourceId: `endpoint/${WHISPER_ENDPOINT_NAME}/variant/${VARIANT}`,
      scalableDimension: 'sagemaker:variant:DesiredInstanceCount',
      minCapacity: 0,
      maxCapacity: 2,
    });
    target.node.addDependency(endpoint);

    const metric = (metricName: string, statistic: string) => new cloudwatch.Metric({
      namespace: 'AWS/SageMaker',
      metricName,
      statistic,
      period: Duration.minutes(1),
      dimensionsMap: { EndpointName: WHISPER_ENDPOINT_NAME },
    });
    target.scaleToTrackMetric('WhisperBacklog', {
      customMetric: metric('ApproximateBacklogSizePerInstance', 'Average'),
      targetValue: 2,
      scaleInCooldown: Duration.minutes(5),
      scaleOutCooldown: Duration.minutes(5),
    });

    // Target tracking can't leave zero: start one instance when a request waits with none running
    const wakeUp = new appscaling.StepScalingAction(this, 'WhisperWakeUp', {
      scalingTarget: target,
      adjustmentType: appscaling.AdjustmentType.CHANGE_IN_CAPACITY,
      cooldown: Duration.minutes(10),
      metricAggregationType: appscaling.MetricAggregationType.AVERAGE,
    });
    wakeUp.addAdjustment({ lowerBound: 0, adjustment: 1 });
    new cloudwatch.Alarm(this, 'WhisperWaiting', {
      metric: metric('HasBacklogWithoutCapacity', 'Average'),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.MISSING,
    }).addAlarmAction(new cwActions.ApplicationScalingAction(wakeUp));

    NagSuppressions.addResourceSuppressions(role, [{
      id: 'AwsSolutions-IAM5',
      reason: 'Object keys under the Whisper prefixes are generated per recording; ECR token, metrics and log stream names have no fixed resource ARNs (metrics limited by namespace).',
    }], true);
    NagSuppressions.addStackSuppressions(this, [
      { id: 'AwsSolutions-SM2', reason: 'SageMaker endpoint, not a notebook.' },
    ]);
  }
}
