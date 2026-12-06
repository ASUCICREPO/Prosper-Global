import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { Construct } from 'constructs';

/**
 * Auth construct: Cognito User Pool (admin-invited users only) + Client.
 *
 * Decision: No Identity Pool | the app never calls AWS services directly from the
 *   browser — uploads go through presigned URLs issued by upload-validator (itself
 *   authorized by the Cognito User Pool authorizer on API Gateway). An Identity Pool
 *   would only add an unused IAM credential path into the data bucket.
 */
export class AuthConstruct extends Construct {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;

  constructor(scope: Construct, id: string) {
    super(scope, id);

    // --- Cognito User Pool ---
    // Decision: Admin-created accounts only (no self sign-up) | ACoRN handles sensitive
    //   humanitarian interview data, so only team members an admin invites can sign in and
    //   upload. Cognito emails each invitee a temporary password, which they must change on
    //   first sign-in. Add users in the Cognito console.
    this.userPool = new cognito.UserPool(this, 'UserPool', {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      userInvitation: {
        emailSubject: 'Your ACoRN account',
        emailBody:
          'Hello,<br><br>An ACoRN account has been created for you.<br><br>'
          + 'Sign in with your email address <b>{username}</b> and this temporary password: <b>{####}</b><br><br>'
          + 'You will be asked to choose a new password the first time you sign in. '
          + 'The temporary password expires in 7 days.<br><br>— ACoRN team',
      },
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: Duration.days(7),
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      signInCaseSensitive: false,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // --- User Pool Client ---
    this.userPoolClient = new cognito.UserPoolClient(this, 'UserPoolClient', {
      userPool: this.userPool,
      preventUserExistenceErrors: true,
      authFlows: {
        userPassword: true,
        userSrp: true,
      },
    });
  }
}
