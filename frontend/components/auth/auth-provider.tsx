'use client';

/**
 * AuthProvider — Cognito sign-in gate for the whole app.
 *
 * Decision: Amplify <Authenticator> with sign-up hidden | accounts are created by an
 *   admin (Cognito console); invitees sign in with the emailed temporary
 *   password and the Authenticator then asks them to choose a new one. The API's
 *   Cognito authorizer attributes uploads to the signed-in user.
 */

import type { ReactNode } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
import ConfigureAmplifyClientSide from '@/lib/amplify-config';
import { AuthContextProvider } from '@/contexts/auth-context';
import LoginHeader, { LoginFooter, SignInHeader } from '@/components/auth/login-page';

const formFields = {
  signIn: {
    username: { label: 'Work email', placeholder: 'you@organisation.org' },
    password: { label: 'Password', placeholder: '' },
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
          <Authenticator hideSignUp loginMechanisms={['email']} formFields={formFields} components={{ Header: LoginHeader, Footer: LoginFooter, SignIn: { Header: SignInHeader } }}>
            <AuthContextProvider>{children}</AuthContextProvider>
          </Authenticator>
        </div>
      </Authenticator.Provider>
    </>
  );
}
