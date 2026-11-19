import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Decision: static export (next build → out/) | served from S3 + CloudFront; IDs are in
  //   the query string (see lib/routes.ts). trailingSlash → each route is <route>/index.html.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
