import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

const apiOrigin = process.env.API_INTERNAL_ORIGIN ?? 'http://127.0.0.1:3001';

export default function nextConfig(phase: string): NextConfig {
  const dailyMode = process.env.DAILY_MODE?.trim();
  const dailyDomain =
    dailyMode === 'fake' ? undefined : process.env.DAILY_DOMAIN?.trim().toLowerCase();
  if (dailyMode === 'real' && !dailyDomain) throw new Error('DAILY_DOMAIN is required');
  if (dailyDomain && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.daily\.co$/.test(dailyDomain))
    throw new Error('DAILY_DOMAIN is invalid');
  const dailyOrigin = dailyDomain ? `https://${dailyDomain}` : null;
  const media = dailyOrigin ? `self "${dailyOrigin}"` : 'self';
  const scriptSrc =
    "script-src 'self' 'unsafe-inline'" +
    (phase === PHASE_DEVELOPMENT_SERVER ? " 'unsafe-eval'" : '');
  const contentSecurityPolicy = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
  return {
    poweredByHeader: false,
    logging: { incomingRequests: { ignore: [/^\/storage(?:\/|\?|$)/i] } },
    allowedDevOrigins: ['127.0.0.1'],
    async headers() {
      return [
        {
          source: '/:path*',
          headers: [
            { key: 'Content-Security-Policy', value: contentSecurityPolicy },
            { key: 'X-Frame-Options', value: 'DENY' },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Referrer-Policy', value: 'same-origin' },
            { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          ],
        },
        ...[
          '/o/:orgSlug/appointments/:appointmentId/room',
          '/portal/:clinicId/visits/:sessionId/join',
        ].map((source) => ({
          source,
          headers: [
            {
              key: 'Content-Security-Policy',
              value: `${contentSecurityPolicy}; frame-src ${dailyOrigin ?? "'none'"}`,
            },
            {
              key: 'Permissions-Policy',
              value: `camera=(${media}), microphone=(${media}), geolocation=()`,
            },
          ],
        })),
        ...['/reset-password', '/invite/:path*', '/verify-email'].map((source) => ({
          source,
          headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
        })),
      ];
    },
    async rewrites() {
      return [
        {
          source: '/api/:path*',
          destination: `${apiOrigin}/api/:path*`,
        },
      ];
    },
  };
}
