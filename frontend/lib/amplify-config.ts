'use client';

/**
 * ConfigureAmplifyClientSide
 *
 * Side-effect-only client component that calls Amplify.configure() once.
 * Import this in the root layout so Amplify is ready before any auth calls.
 * Renders nothing — it exists purely for its side effect.
 */

import { Amplify } from 'aws-amplify';
import config from '@/lib/config';

Amplify.configure(
  {
    Auth: {
      Cognito: {
        userPoolId: config.userPoolId,
        userPoolClientId: config.userPoolClientId,
        identityPoolId: config.identityPoolId,
      },
    },
  },
  { ssr: true },
);

export default function ConfigureAmplifyClientSide() {
  return null;
}
