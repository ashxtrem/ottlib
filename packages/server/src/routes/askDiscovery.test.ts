import { expect, it, vi } from 'vitest';
import * as metadata from '../providers/metadata/metadataProviders.js';
import type { MetadataProvider, RelatedTitle } from '../providers/metadata/MetadataProvider.js';
import { draft, gate, header, library, other, setup } from './askTestSetup.js';

const title: RelatedTitle = { id: '1234', title: 'Other Film', releaseDate: '2001-05-14',
  mediaType: 'movie', posterUrl: null, role: null, rating: 8 };

function discovery(identify: NonNullable<MetadataProvider['identifyReleased']> = async () => title, runtime = 97) {
  const identifyReleased = vi.fn(identify);
  const getDetails = vi.fn(async () => ({ title: title.title, year: 2001, providerId: '1234', rating: 8,
    runtime, genres: ['Mystery'], overview: null, imdbId: null, posterUrl: null, backdropUrl: null, cast: [] }));
  vi.spyOn(metadata, 'createMetadataProviders').mockReturnValue([{
    name: 'tmdb', identifyReleased, searchCandidates: async () => [], getDetails
  }]);
  return { identifyReleased, getDetails };
}

it('verification may finish out of order, never delays library results and drops newly acquired titles', async () => {
  const blocked = gate();
  const picked = gate();
  const { enable, start, finish, request, add } = setup(async function* () {
    yield header + other + library;
    picked.release();
    yield other;
  });
  discovery(async () => { await blocked.wait; return { ...title, id: '910004' }; });
  await enable();
  const run = await start(draft({ scopes: ['library', 'discover'] }));
  await picked.wait;
  add(title.title, 95, 2001, ['Mystery'], 'Recently acquired');
  blocked.release();
  const result = await finish(run.runId);
  expect(result.at(-1)).toMatchObject({ outcome: 'complete', libraryCount: 1, discoverCount: 0 });
  expect((await request('history')).json().entries[0].discoverCount).toBe(0);
});

it('uses verified external facts once, deduplicates discoveries, omits invented roles and rechecks saved cards', async () => {
  const { enable, start, finish, request, db, calls } = setup(async function* () { yield header + other + other; });
  const { getDetails } = discovery();
  await enable();
  const run = await start(draft({ scopes: ['discover'], text: 'Mystery under two hours' }));
  const result = await finish(run.runId);
  const card = result.find(e => e.kind === 'discover')!;
  expect(card.suggestion).toMatchObject({ title: 'Other Film', mediaType: 'movie', tmdbId: '1234', role: null, year: 2001 });
  expect(result.at(-1)).toMatchObject({ discoverCount: 1 });
  expect((await request('feedback', 'PUT', { pickId: card.pickId, vote: 'like' })).statusCode).toBe(204);
  const second = await start(draft({ scopes: ['discover'], text: 'Mystery under two hours' }));
  await finish(second.runId);
  expect(calls.at(-1)?.prompt).toContain('"title":"Other Film","vote":"like"');
  expect(getDetails.mock.calls.length).toBeLessThanOrEqual(2);
  const list = (await request('history')).json().entries;
  db.prepare("UPDATE movies SET provider_id='1234',missing=1 WHERE id=1").run();
  expect((await request('history/' + list[0].id)).json().picks).toEqual([]);
  await finish((await start(draft({ scopes: ['discover'], text: 'Mystery under two hours' }))).runId);
  expect(calls.at(-1)?.prompt).not.toContain('Other Film');
});

it.each(['Library only', 'Only from my library', 'Under two hours with Hindi audio', '4K HDR movies'])(
  'prevents unverifiable external recommendations for "%s"', async text => {
    const { enable, start, finish } = setup(async function* () { yield header + other; });
    const { identifyReleased } = discovery();
    await enable();
    const result = await finish((await start(draft({ text, scopes: ['library', 'discover'] }))).runId);
    expect(identifyReleased).not.toHaveBeenCalled();
    expect(result.at(-1)).toMatchObject({ discoverCount: 0 });
  });

it('saves included usage when there are no eligible files or verifiable outside options', async () => {
  const { enable, start, finish, calls } = setup();
  const { identifyReleased } = discovery();
  await enable();
  const events = await finish((await start(draft({ text: '4K HDR movies', scopes: ['library', 'discover'] }))).runId);
  expect(events.filter(e => e.kind === 'notice').map(e => e.code)).toEqual(['LOCAL_FORMAT_REQUIRED', 'NO_MATCHES']);
  expect(events.at(-1)).toMatchObject({ outcome: 'complete', libraryCount: 0, discoverCount: 0 });
  expect(calls).toHaveLength(0);
  expect(identifyReleased).not.toHaveBeenCalled();
});

it('enforces required verified runtime, even for an apparently plausible match', async () => {
  const { enable, start, finish } = setup(async function* () { yield header + other; });
  const { getDetails } = discovery(undefined, 120);
  await enable();
  const result = await finish((await start(draft({ text: 'Under two hours', scopes: ['discover'] }))).runId);
  expect(getDetails).toHaveBeenCalledOnce();
  expect(result.at(-1)).toMatchObject({ discoverCount: 0 });
});

it('limits simultaneous lookups and attempts, reporting lookup failure without discarding a library card', async () => {
  const { enable, start, finish } = setup(async function* () {
    yield header + Array.from({ length: 30 }, (_, i) => other.replace('Other Film', 'Title ' + i)).join('') + library;
  });
  let active = 0, max = 0;
  const { identifyReleased } = discovery(async () => {
    max = Math.max(max, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    throw new Error('external-service-secret');
  });
  await enable();
  const result = await finish((await start(draft({ scopes: ['library', 'discover'] }))).runId);
  expect(max).toBe(2);
  expect(identifyReleased).toHaveBeenCalledTimes(10);
  expect(result.at(-1)).toMatchObject({ libraryCount: 1 });
  expect(result).toContainEqual(expect.objectContaining({ code: 'DISCOVERY_UNAVAILABLE' }));
  expect(JSON.stringify(result)).not.toContain('external-service-secret');
});
