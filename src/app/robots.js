const SITE_URL = 'https://www.dhanakiist.org';

export default function robots() {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/api/certificates/status'],
        disallow: [
          '/admin',
          '/foodfestadmin',
          '/api/',
          '/data',
          '/cart',
          '/payment',
          '/payment-success',
          '/payment-failure',
          '/payment-failed',
          '/profile',
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
