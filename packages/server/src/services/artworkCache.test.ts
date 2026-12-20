import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { artworkLimits as limits } from '../config/artwork.js';
import { ArtworkCache, digest } from './artworkCache.js';
import { fakeJpeg } from './frames/frameFixture.js';

it('prunes old variants, removes interrupted writes and ignores corrupted entries', async () => {
  const root = await mkdtemp(join(tmpdir(),'ott-cache-test-'));
  const dir = join(root,'artwork-cache-v1');
  const previous = {...limits};
  try {
    limits.memoryEntries = 1;
    limits.diskBytes = fakeJpeg.length * 2;
    const cache = new ArtworkCache(root);
    const [a,b,c] = ['a','b','c'].map(key => digest(key));
    await cache.put(a,fakeJpeg);
    await cache.put(b,fakeJpeg);
    await cache.put(c,fakeJpeg);
    expect(await cache.get(a)).toBeUndefined();
    expect(await cache.get(b)).toEqual(fakeJpeg);
    const partial = join(dir,'aaaaaaaa-bbbb-cccc-dddd-ffffffffffff.part');
    await writeFile(partial,'incomplete');
    await writeFile(join(dir,b+'-'+digest(fakeJpeg)+'.jpg'),Buffer.alloc(fakeJpeg.length));
    const next = new ArtworkCache(root);
    expect(await next.get(b)).toBeUndefined();
    expect(await next.get(c)).toEqual(fakeJpeg);
    expect(await readdir(dir)).toHaveLength(2);
  } finally {
    Object.assign(limits, previous);
    await rm(root,{recursive:true,force:true});
  }
});
