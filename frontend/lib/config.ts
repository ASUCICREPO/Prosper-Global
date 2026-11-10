/**
 * Typed environment configuration.
 *
 * NEXT_PUBLIC_* vars must be referenced as direct static property accesses
 * (process.env.NEXT_PUBLIC_FOO) so Next.js can inline them into the client
 * bundle. Values come from .env.local (see .env.local.example) — no deployed
 * resource IDs are hardcoded here.
 */

export const config = {
  apiUrl: process.env.NEXT_PUBLIC_API_URL ?? '',
  awsRegion: process.env.NEXT_PUBLIC_AWS_REGION ?? 'us-east-1',
  userPoolId: process.env.NEXT_PUBLIC_USER_POOL_ID ?? '',
  userPoolClientId: process.env.NEXT_PUBLIC_USER_POOL_CLIENT_ID ?? '',
  identityPoolId: process.env.NEXT_PUBLIC_IDENTITY_POOL_ID ?? '',
};

/** Build a full API URL from a relative path. */
export function getApiEndpoint(path = ''): string {
  const baseUrl = config.apiUrl.replace(/\/+$/, '');
  if (!path) return baseUrl;
  return `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

export default config;
