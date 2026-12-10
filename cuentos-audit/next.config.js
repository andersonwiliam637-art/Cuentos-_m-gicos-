/** @type {import('next').NextConfig} */
const authBaseUrl = process.env.NEON_AUTH_BASE_URL;

const nextConfig = {
  poweredByHeader: false,
  async rewrites() {
    if (!authBaseUrl) return [];
    return [{
      source: '/api/auth/:path*',
      destination: `${authBaseUrl.replace(/\\/$/, '')}/:path*`
    }];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }
      ]
    }];
  }
};

module.exports = nextConfig;
