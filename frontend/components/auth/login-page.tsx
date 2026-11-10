'use client';

/**
 * LoginHeader — ACoRN branding shown above the Amplify sign-in / sign-up form.
 */

import { Sprout } from 'lucide-react';

export default function LoginHeader() {
  return (
    <div data-testid="login-page" className="pt-12 pb-6 text-center">
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
        <Sprout className="size-6" aria-hidden="true" />
      </span>
      <h1 className="text-3xl font-bold tracking-tight">ACoRN</h1>
      <p className="mt-1 text-sm text-muted-foreground">Automated Community-based Rapid Needs</p>
      <p className="mt-1 text-xs text-muted-foreground">Sign in to upload recordings and view program reports.</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Accounts are created by an administrator — use the temporary password from your invitation email.
      </p>
    </div>
  );
}
