'use client';

/**
 * AuthContext — the signed-in Cognito user (name, email) and signOut.
 *
 * Must be rendered inside the Amplify <Authenticator> (see AuthProvider), which only
 * renders its children once the user has signed in.
 */

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuthenticator } from '@aws-amplify/ui-react';
import { fetchUserAttributes } from 'aws-amplify/auth';

export interface AuthUser {
  userId: string;
  username: string;
  email?: string;
  /** Display name: the Cognito `name` attribute, falling back to the email */
  displayName: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthContextProvider({ children }: { children: ReactNode }) {
  const { user: cognitoUser, authStatus, signOut } = useAuthenticator((ctx) => [ctx.user, ctx.authStatus]);
  const [attributes, setAttributes] = useState<{ email?: string; name?: string } | null>(null);

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      setAttributes(null);
      return;
    }
    let cancelled = false;
    fetchUserAttributes()
      .then((attrs) => !cancelled && setAttributes({ email: attrs.email, name: attrs.name }))
      .catch(() => !cancelled && setAttributes({}));
    return () => {
      cancelled = true;
    };
  }, [authStatus, cognitoUser?.userId]);

  const value = useMemo<AuthContextValue>(() => {
    const user: AuthUser | null = cognitoUser
      ? {
          userId: cognitoUser.userId,
          username: cognitoUser.username,
          email: attributes?.email ?? cognitoUser.signInDetails?.loginId,
          displayName: attributes?.name || attributes?.email || cognitoUser.signInDetails?.loginId || cognitoUser.username,
        }
      : null;
    return {
      user,
      isAuthenticated: authStatus === 'authenticated',
      isLoading: authStatus === 'configuring',
      signOut,
    };
  }, [cognitoUser, attributes, authStatus, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === undefined) throw new Error('useAuth must be used within an AuthContextProvider');
  return ctx;
}
