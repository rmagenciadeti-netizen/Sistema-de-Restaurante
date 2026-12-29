import type { NextConfig } from 'next';

const apiTarget = (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000/api/v1').replace(/\/$/, '');

const nextConfig: NextConfig = {
  allowedDevOrigins: ["*.vercel.run", "*.p3.mlaiworld.com"],
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  async rewrites() {
    return [{ source: '/api-proxy/:path*', destination: `${apiTarget}/:path*` }];
  },
};

export default nextConfig;
