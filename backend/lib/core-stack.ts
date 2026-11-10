import * as cdk from 'aws-cdk-lib';
import { Aspects, Stack } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';
import { StorageConstruct } from './constructs/storage-construct.js';
import { AuthConstruct } from './constructs/auth-construct.js';

export interface AcornCoreStackProps extends cdk.StackProps {
  allowedOrigins: string[];
}

/**
 * AcornCoreStack — foundational resources: storage (S3, DynamoDB, KMS) and auth (Cognito).
 * Other stacks import values via CfnOutput exports.
 */
export class AcornCoreStack extends Stack {
  constructor(scope: Construct, id: string, props: AcornCoreStackProps) {
    super(scope, id, props);

    Aspects.of(this).add(new AwsSolutionsChecks({ verbose: true }));

    const { allowedOrigins } = props;

    // --- Storage ---
    const storage = new StorageConstruct(this, 'Storage', { allowedOrigins });

    // --- Auth ---
    const auth = new AuthConstruct(this, 'Auth', {
      dataBucketArn: storage.dataBucket.bucketArn,
    });

    // =========================================================================
    // CfnOutputs
    // =========================================================================
    new cdk.CfnOutput(this, 'DataBucketName', {
      value: storage.dataBucket.bucketName,
      exportName: `${this.stackName}-DataBucketName`,
    });
    new cdk.CfnOutput(this, 'DataBucketArn', {
      value: storage.dataBucket.bucketArn,
      exportName: `${this.stackName}-DataBucketArn`,
    });
    new cdk.CfnOutput(this, 'AccessLogsBucketName', {
      value: storage.accessLogsBucket.bucketName,
      exportName: `${this.stackName}-AccessLogsBucketName`,
    });
    new cdk.CfnOutput(this, 'AssessmentsTableName', {
      value: storage.assessmentsTable.tableName,
      exportName: `${this.stackName}-AssessmentsTableName`,
    });
    new cdk.CfnOutput(this, 'AssessmentsTableArn', {
      value: storage.assessmentsTable.tableArn,
      exportName: `${this.stackName}-AssessmentsTableArn`,
    });
    new cdk.CfnOutput(this, 'ProgramsTableName', {
      value: storage.programsTable.tableName,
      exportName: `${this.stackName}-ProgramsTableName`,
    });
    new cdk.CfnOutput(this, 'ProgramsTableArn', {
      value: storage.programsTable.tableArn,
      exportName: `${this.stackName}-ProgramsTableArn`,
    });
    new cdk.CfnOutput(this, 'TokenMapTableName', {
      value: storage.tokenMapTable.tableName,
      exportName: `${this.stackName}-TokenMapTableName`,
    });
    new cdk.CfnOutput(this, 'TokenMapTableArn', {
      value: storage.tokenMapTable.tableArn,
      exportName: `${this.stackName}-TokenMapTableArn`,
    });
    new cdk.CfnOutput(this, 'KmsKeyArn', {
      value: storage.tokenMapKey.keyArn,
      exportName: `${this.stackName}-KmsKeyArn`,
    });
    new cdk.CfnOutput(this, 'UserPoolId', {
      value: auth.userPool.userPoolId,
      exportName: `${this.stackName}-UserPoolId`,
    });
    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value: auth.userPoolClient.userPoolClientId,
      exportName: `${this.stackName}-UserPoolClientId`,
    });
    new cdk.CfnOutput(this, 'IdentityPoolId', {
      value: auth.identityPool.ref,
      exportName: `${this.stackName}-IdentityPoolId`,
    });

    // =========================================================================
    // cdk-nag Suppressions
    // =========================================================================
    NagSuppressions.addResourceSuppressions(auth.userPool, [
      {
        id: 'AwsSolutions-COG2',
        reason: 'ADR: MFA not required for MVP — humanitarian field workers need frictionless access; will evaluate post-launch',
      },
      {
        id: 'AwsSolutions-COG8',
        reason: 'ADR: Plus tier (advanced security) not needed for MVP — $0.02/MAU with no free tier; will evaluate post-launch',
      },
    ], true);

    NagSuppressions.addResourceSuppressions(storage.accessLogsBucket, [{
      id: 'AwsSolutions-S1',
      reason: 'This IS the access logs destination bucket — enabling logging on it would create an infinite loop',
    }]);

    NagSuppressions.addResourceSuppressions(auth.authenticatedRole, [{
      id: 'AwsSolutions-IAM5',
      reason: 'S3 PutObject scoped to raw/* prefix — wildcard required because upload keys are user-generated',
    }], true);
  }
}
