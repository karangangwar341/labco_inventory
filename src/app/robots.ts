import type { MetadataRoute } from 'next';

/**
 * Private authenticated internal operations app — disallow crawler indexing.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      disallow: '/',
    },
  };
}
