'use client';

/**
 * Sign-in branding (Figma "01 Sign in"): logo lockup above the card, card heading,
 * and a footer note. There is no "Create an account" link — accounts are created
 * by an administrator.
 */

import { LogoLockup } from '@/components/layout/logo';

export default function LoginHeader() {
  return (
    <div data-testid="login-page" className="flex flex-col items-center pt-10 pb-6">
      <LogoLockup size={34} />
    </div>
  );
}

/** Heading inside the sign-in card. */
export function SignInHeader() {
  return (
    <div className="px-8 pt-8">
      <h2 className="text-[22px] leading-[1.3] font-semibold">Sign in</h2>
      <p className="mt-1.5 text-sm text-muted-foreground">Use your work email to open your programs.</p>
    </div>
  );
}

/** Note under the card (replaces "New to ACoRN? Create an account"). */
export function LoginFooter() {
  return (
    <p className="mx-auto max-w-[400px] px-4 pt-6 text-center text-xs leading-[1.4] text-muted-foreground">
      Accounts are created by an administrator. New team members get an email with a temporary password and choose
      their own on first sign-in.
    </p>
  );
}
