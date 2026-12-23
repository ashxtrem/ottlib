import { basename, extname } from 'node:path';
import type { CastMember } from '@ottlib/shared';
import type { PosterCacheService } from './posterCacheService.js';

/** A cached file name that follows the remote file, so a title sharing it reuses the same file and a changed image gets a new name. */
function stableKey(prefix: string, url: string): string {
  const path = new URL(url).pathname;
  return `${prefix}-${basename(path, extname(path))}`;
}

/** Never refreshes: the name already changes with the remote path. A failed download leaves the image out. */
export async function cacheStableImage(cache: PosterCacheService, url: string | null, kind: 'logos' | 'people', prefix: string): Promise<string | null> {
  if (!url) return null;
  try { return await cache.cache(url, kind, stableKey(prefix, url), false); } catch { return null; }
}

/** The cast with their photos on this server. */
export function cacheCastPhotos(cache: PosterCacheService, providerName: string, members: CastMember[]): Promise<CastMember[]> {
  return Promise.all(members.map(async (member) => {
    const file = await cacheStableImage(cache, member.photoUrl, 'people', `${providerName}-person`);
    return { name: member.name, photoUrl: file ? `/media/people/${file}` : null };
  }));
}
