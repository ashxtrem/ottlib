import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { askLimits } from '../config/ask.js';
import { CatalogService } from '../services/catalogService.js';
import { summarize, type Group } from '../services/catalogGrouping.js';
import { draft, header, library, setup } from './askTestSetup.js';

it('ranks the whole 10,000-title catalogue before trimming the UTF-8 prompt, with real visibility and playback checks', async () => {
  const { start, enable, finish, calls } = setup(async function* () { yield header + library; });
  const read = CatalogService.prototype.groups;
  const hidden = randomUUID();
  let large: Group[] | undefined;
  vi.spyOn(CatalogService.prototype, 'groups').mockImplementation(function (this: CatalogService, scope) {
    if (large) return large;
    const source = read.call(this, scope)[0];
    const text = 'मौसम और रात की कहानी '.repeat(22);
    const entry = (title: string, key = randomUUID()): Group => ({
      ...source, item: { ...source.item, key, title, overview: text }
    });
    const offline = entry('Mélodie on an offline drive');
    offline.item.available = false;
    const gap = entry('Mélodie with an episode gap');
    gap.item.kind = 'series';
    gap.item.requiresConfirmation = true;
    const hiddenTitle = entry('Hidden Mélodie', hidden);
    const incomplete = entry('Unresolved Mélodie');
    incomplete.item.kind = 'unresolved';
    large = [
      ...Array.from({ length: 9995 }, (_, i) => entry('The other story ' + i)),
      hiddenTitle, offline, gap, incomplete, entry('Mélodie')
    ];
    return large;
  });
  await enable();
  const run = await start(draft({ text: 'Melodie', excludedKeys: [hidden] }));
  const events = await finish(run.runId);
  expect(large).toHaveLength(10000);
  expect(events.find(event => event.kind === 'library')).toMatchObject({ item: { title: 'Mélodie' } });
  const prompt = calls[0].prompt;
  const { candidates } = JSON.parse(prompt.split('\n').at(-1)!);
  expect(candidates.length).toBeGreaterThan(1);
  expect(candidates.length).toBeLessThanOrEqual(askLimits.candidateCount);
  expect(Buffer.byteLength(JSON.stringify(candidates))).toBeLessThanOrEqual(askLimits.candidateBytes);
  expect(candidates[0]).toMatchObject({ ref: 'c1', title: 'Mélodie' });
  expect(prompt).not.toMatch(/Unresolved Mélodie|offline drive|Hidden Mélodie|episode gap|private-file-|\.mkv|\/api\/artwork/);
}, 15000);

it('neither splices opposite audio and picture facts across editions nor suggests a series after an episode gap', async () => {
  const { start, enable, finish, calls } = setup(async function* () { yield header; });
  const read = CatalogService.prototype.groups;
  vi.spyOn(CatalogService.prototype, 'groups').mockImplementation(function (this: CatalogService, scope) {
    const file = read.call(this, scope)[0].selected;
    const selected = { ...file, languages: 'eng', height: 2160, subtitles: 'hin' };
    const alternate = { ...file, id: 42, edition: randomUUID(), languages: 'hin', height: 1080 };
    const incomplete = { ...file, metadata_media_type: 'tv' as const, season: 1, episode: 2, languages: 'hin', height: 2160 };
    return [summarize([alternate, selected], false), summarize([incomplete], false)];
  });
  await enable();
  const run = await start(draft({ text: 'I love mysteries. Find something in 4K with Hindi audio.' }));
  expect((await finish(run.runId)).at(-1)).toMatchObject({ libraryCount: 0, outcome: 'complete' });
  expect(JSON.parse(calls[0].prompt.split('\n').at(-1)!).candidates).toEqual([]);
});
