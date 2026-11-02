'use client';

/**
 * AuthContext
 *
 * Provides user, isAuthenticated, isLoading, and signOut to the component tree.
 * Listens for Amplify Hub auth events so state stays in sync with sign-in/out.
 */

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  type ReactNode,
} from 'react';
import { getCurrentUser, signOut as amplifySignOut } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';

/** Minimal user shape exposed by the context */
export interface AuthUser {
  userId: string;
  username: string;
  email?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthContextProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  /** Fetch the currently signed-in user (if any). */
  const checkUser = useCallback(async () => {
    try {
      const currentUser = await getCurrentUser();
      setUser({
        userId: currentUser.userId,
        username: currentUser.username,
        email: currentUser.signInDetails?.loginId,
      });
    } catch {
      // No authenticated user
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  /** Sign the user out and clear local state. */
  const signOut = useCallback(async () => {
    await amplifySignOut();
    setUser(null);
  }, []);

  // Check user on mount and listen for Hub auth events
  useEffect(() => {
    checkUser();

    const unsubscribe = Hub.listen('auth', ({ payload }) => {
      switch (payload.event) {
        case 'signedIn':
          checkUser();
          break;
        case 'signedOut':
          setUser(null);
          setIsLoading(false);
          break;
      }
    });

    return unsubscribe;
  }, [checkUser]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: user !== null,
      isLoading,
      signOut,
    }),
    [user, isLoading, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Hook to access the auth context. Must be used inside AuthContextProvider.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === undefined) {
    throw new Error('useAuth must be used within an AuthContextProvider');
  }
  return ctx;
}
