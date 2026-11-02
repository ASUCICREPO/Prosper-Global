'use client';

/**
 * AuthProvider
 *
 * Wraps children with the Amplify Authenticator (handles login/signup/password
 * reset) and the app's AuthContext so downstream components can call useAuth().
 */

import type { ReactNode } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
import { AuthContextProvider } from '@/contexts/auth-context';

interface AuthProviderProps {
  children: ReactNode;
}

export default function AuthProvider({ children }: AuthProviderProps) {
  return (
    <Authenticator>
      <AuthContextProvider>{children}</AuthContextProvider>
    </Authenticator>
  );
}
