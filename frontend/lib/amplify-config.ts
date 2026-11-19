'use client';

/**
 * ConfigureAmplifyClientSide — calls Amplify.configure() once with the Cognito
 * User Pool from .env.local. Renders nothing; it exists for its side effect.
 */

import { Amplify } from 'aws-amplify';
import config from '@/lib/config';

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: config.userPoolId,
      userPoolClientId: config.userPoolClientId,
      identityPoolId: config.identityPoolId,
      loginWith: { email: true },
    },
  },
});

export default function ConfigureAmplifyClientSide() {
  return null;
}
