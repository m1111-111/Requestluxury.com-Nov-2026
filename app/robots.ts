import type { MetadataRoute } from 'next';
import { SITE } from '@/lib/constants';
import { isIndexingAllowed, robotsConfig } from '@/lib/seo';

/** Blocks every crawler unless NEXT_PUBLIC_ALLOW_INDEXING is exactly 'true' (see lib/seo.ts). */
export default function robots(): MetadataRoute.Robots {
  return robotsConfig(isIndexingAllowed(), SITE.url);
}
