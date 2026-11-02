/**
 * ACoRN Frontend - Application Configuration
 *
 * Reads all NEXT_PUBLIC_ environment variables.
 * In production, throws if NEXT_PUBLIC_API_URL is missing.
 * In development, falls back to empty strings with console warnings.
 */

function getEnvVar(name: string, required: boolean): string {
  const value = process.env[name] ?? '';

  if (!value) {
    // Only throw in the browser at runtime — never during Next.js static generation
    if (process.env.NODE_ENV === 'production' && required && typeof window !== 'undefined') {
      throw new Error(`Missing required environment variable: ${name}`);
    }
    if (typeof window !== 'undefined') {
      console.warn(`[ACoRN] Environment variable ${name} is not set. Using empty fallback.`);
    }
  }

  return value;
}

export const config = {
  /** Base URL for the ACoRN API Gateway */
  apiUrl: getEnvVar('NEXT_PUBLIC_API_URL', true),

  /** AWS region (e.g. us-east-1) */
  awsRegion: getEnvVar('NEXT_PUBLIC_AWS_REGION', false),

  /** Cognito User Pool ID */
  userPoolId: getEnvVar('NEXT_PUBLIC_USER_POOL_ID', false),

  /** Cognito User Pool Client ID */
  userPoolClientId: getEnvVar('NEXT_PUBLIC_USER_POOL_CLIENT_ID', false),

  /** Cognito Identity Pool ID */
  identityPoolId: getEnvVar('NEXT_PUBLIC_IDENTITY_POOL_ID', false),
};

export default config;
