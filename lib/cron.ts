import { createHash, timingSafeEqual } from 'node:crypto';

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * True only for the exact header "Bearer <CRON_SECRET>". Vercel sends this header to its own
 * crons; the external 15-minute caller sends it too. Both sides are hashed first, so the
 * comparison takes the same time whatever the length or content of the header.
 */
export function isCronAuthorised(authorization: string | null, secret: string | undefined): boolean {
  if (!secret || !authorization) return false;
  return timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`));
}
