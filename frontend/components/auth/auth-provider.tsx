'use client';

/**
 * AuthProvider — Cognito sign-in gate for the whole app.
 *
 * Decision: Amplify <Authenticator> with sign-up hidden | accounts are created by an
 *   admin (backend/scripts/add-user.ps1); invitees sign in with the emailed temporary
 *   password and the Authenticator then asks them to choose a new one. The API's
 *   Cognito authorizer attributes uploads to the signed-in user.
 */

import type { ReactNode } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
import ConfigureAmplifyClientSide from '@/lib/amplify-config';
import { AuthContextProvider } from '@/contexts/auth-context';
import LoginHeader from '@/components/auth/login-page';

const formFields = {
  signIn: {
    username: { label: 'Email', placeholder: 'you@organisation.org' },
  },
  forceNewPassword: {
    password: { label: 'New password', placeholder: 'Choose a new password' },
  },
};

export default function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <>
      <ConfigureAmplifyClientSide />
      <Authenticator.Provider>
        <div className="acorn-auth">
          <Authenticator hideSignUp loginMechanisms={['email']} formFields={formFields} components={{ Header: LoginHeader }}>
            <AuthContextProvider>{children}</AuthContextProvider>
          </Authenticator>
        </div>
      </Authenticator.Provider>
    </>
  );
}
