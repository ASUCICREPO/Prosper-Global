import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface AuthConstructProps {
  dataBucketArn: string;
}

/**
 * Auth construct: Cognito User Pool (admin-invited users only) + Client + Identity Pool.
 * Authenticated role has S3 upload permission to the raw/ prefix.
 */
export class AuthConstruct extends Construct {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;
  public readonly identityPool: cognito.CfnIdentityPool;
  public readonly authenticatedRole: iam.Role;

  constructor(scope: Construct, id: string, props: AuthConstructProps) {
    super(scope, id);

    // --- Cognito User Pool ---
    // Decision: Admin-created accounts only (no self sign-up) | ACoRN handles sensitive
    //   humanitarian interview data, so only team members an admin invites can sign in and
    //   upload. Cognito emails each invitee a temporary password, which they must change on
    //   first sign-in. Add users with backend/scripts/add-user.ps1 (or the Cognito console).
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

    // --- Identity Pool ---
    this.identityPool = new cognito.CfnIdentityPool(this, 'IdentityPool', {
      allowUnauthenticatedIdentities: false,
      cognitoIdentityProviders: [{
        clientId: this.userPoolClient.userPoolClientId,
        providerName: this.userPool.userPoolProviderName,
      }],
    });

    // --- Authenticated Role ---
    this.authenticatedRole = new iam.Role(this, 'AuthenticatedRole', {
      assumedBy: new iam.FederatedPrincipal(
        'cognito-identity.amazonaws.com',
        {
          'StringEquals': {
            'cognito-identity.amazonaws.com:aud': this.identityPool.ref,
          },
          'ForAnyValue:StringLike': {
            'cognito-identity.amazonaws.com:amr': 'authenticated',
          },
        },
        'sts:AssumeRoleWithWebIdentity',
      ),
    });

    // Grant authenticated users S3 upload to raw/ prefix
    this.authenticatedRole.addToPolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject'],
      resources: [`${props.dataBucketArn}/raw/*`],
    }));

    // Attach role to identity pool
    new cognito.CfnIdentityPoolRoleAttachment(this, 'IdentityPoolRoleAttachment', {
      identityPoolId: this.identityPool.ref,
      roles: {
        authenticated: this.authenticatedRole.roleArn,
      },
    });
  }
}
