'use client';

/**
 * LoginPage
 *
 * Branded wrapper shown around the Authenticator.
 * Displays the ACoRN logo/title and a short description above the auth form.
 */

export default function LoginPage() {
  return (
    <div
      data-testid="login-page"
      className="flex min-h-screen flex-col items-center justify-center bg-neutral-50 px-4 dark:bg-neutral-900"
    >
      {/* Brand header */}
      <div className="mb-8 text-center">
        <h1 className="text-4xl font-bold text-primary">ACoRN</h1>
        <p className="mt-2 text-lg text-neutral-600 dark:text-neutral-400">
          Automated Community-based Rapid Needs
        </p>
        <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-500">
          Sign in to access the assessment pipeline dashboard.
        </p>
      </div>
    </div>
  );
}
