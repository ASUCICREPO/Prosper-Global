import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // "Assessments" became programs + recordings; keep old links working
  async redirects() {
    return [
      { source: '/pipeline', destination: '/programs', permanent: false },
      { source: '/assessments/:id', destination: '/recordings/:id', permanent: false },
    ];
  },
};

export default nextConfig;
