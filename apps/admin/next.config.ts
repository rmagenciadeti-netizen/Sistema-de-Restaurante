import type { NextConfig } from 'next';

const apiTarget = (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000/api/v1').replace(/\/$/, '');
const isProd = process.env.NODE_ENV === 'production';

// Content-Security-Policy is issued per request by proxy.ts (nonce + strict-dynamic), because a static header cannot carry a nonce.
// Inline style attributes used by React are allowed via style-src; scripts never use 'unsafe-inline' outside development tooling.
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }] : []),
];

const nextConfig: NextConfig = {
  allowedDevOrigins: ["*.vercel.run", "*.p6.mlaiworld.com", "*.p3.mlaiworld.com"],
  reactStrictMode: true,
  poweredByHeader: false,
  // Migration files are uploaded through the /api-proxy rewrite (the API enforces its own 20 MB limit).
  experimental: { proxyClientMaxBodySize: '25mb' },
  env: { NEXT_PUBLIC_RM_APP: 'admin' },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async rewrites() {
    return [{ source: '/api-proxy/:path*', destination: `${apiTarget}/:path*` }];
  },
};

export default nextConfig;
