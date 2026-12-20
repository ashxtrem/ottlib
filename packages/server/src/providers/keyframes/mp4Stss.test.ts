import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMp4Index, mp4Stss } from './mp4Stss.js';

function words(...values: number[]) {
  const data = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => data.writeUInt32BE(value, i * 4));
  return data;
}

function box(name: string, ...parts: Buffer[]) {
  const body = Buffer.concat(parts);
  return Buffer.concat([words(body.length + 8), Buffer.from(name), body]);
}

const sps = Buffer.from('6742c01eda0280b7fe5c05050502', 'hex');
const pps = Buffer.from('68ce3c80', 'hex');
const avcConfig = Buffer.concat([
  Buffer.from([1, 66, 192, 30, 255, 225, 0, sps.length]), sps, Buffer.from([1, 0, pps.length]), pps
]);

const defaults = {
  avcConfig,
  sync: [1, 3, 5], durations: [2, 500, 4, 1000], duration: 5000, movieDuration: 5000,
  scale: 1000, offset: 8, shift: 100, composition: [6, 100], rate: 65536,
};

function fixture(overrides: Partial<typeof defaults> = {}) {
  const f = { ...defaults, ...overrides };
  const header = (duration: number) => words(0, 0, 0, f.scale, duration);
  const table = box('stbl',
    box('stsd', words(0, 1), box('avc1', words(0, 1), Buffer.alloc(70), box('avcC', f.avcConfig))),
    box('stsz', words(0, 1, 6)), box('stsc', words(0, 1, 1, 6, 1)), box('stco', words(0, 1, f.offset)),
    box('stts', words(0, f.durations.length / 2, ...f.durations)),
    box('ctts', words(0, f.composition.length / 2, ...f.composition)),
    box('stss', words(0, f.sync.length, ...f.sync)));
  const edit = box('edts', box('elst', words(0, 1, f.movieDuration, f.shift, f.rate)));
  const video = box('mdia', box('hdlr', words(0, 0), Buffer.from('vide')), box('mdhd', header(f.duration)), box('minf', table));
  return Buffer.concat([box('mvhd', header(f.movieDuration)), box('trak', edit, video)]);
}

describe('MP4 sync samples', () => {
  const range = { start: 8, end: 14 };
  it('rejects truncated AVC configuration records and invalid SPS or PPS lengths', () => {
    for (let end = 0; end < avcConfig.length; end++) {
      expect(parseMp4Index(fixture({ avcConfig: avcConfig.subarray(0, end) }), range)).toBeNull();
    }
    for (const offset of [6, 9 + sps.length]) {
      for (const length of [0, 65535]) {
        const damaged = Buffer.from(avcConfig);
        damaged.writeUInt16BE(length, offset);
        expect(parseMp4Index(fixture({ avcConfig: damaged }), range)).toBeNull();
      }
    }
  });
  it('maps variable frame durations and a full-length edit onto the film timeline', () => {
    expect(parseMp4Index(fixture(), range)).toEqual([0, 1000, 3000]);
  });

  it.each([
    { sync: [] }, { sync: [2, 3] }, { sync: [1, 1] }, { sync: [1, 7] }, { sync: [1, 5, 3] },
    { scale: 0 }, { composition: [5, 100] }, { composition: [7, 100] }, { durations: [6, 0] },
    { durations: [5, 1000] }, { duration: 4900 }, { movieDuration: 6000 }, { offset: 9 },
    { shift: 99 }, { shift: 0xffffffff }, { rate: 0 },
    { sync: [1, 2], durations: [1, 500, 5, 2200], duration: 11500, movieDuration: 11500 },
  ])('rejects unsafe timing or incomplete samples %j', (overrides) => {
    expect(parseMp4Index(fixture(overrides), range)).toBeNull();
  });

  it('rejects fragments, truncated boxes and missing sync tables', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ottlib-stss-'));
    try {
      const movie = fixture();
      const data = box('mdat', Buffer.alloc(6));
      const valid = Buffer.concat([data, box('moov', movie)]);
      const missing = Buffer.from(valid);
      missing.write('free', missing.indexOf('stss'));
      const cases = [valid, missing, valid.subarray(0, -1), Buffer.concat([valid, box('moof')]),
        Buffer.concat([data, box('moov', movie, box('mvex'))]), words(1, 0, 0xffffffff, 0xffffffff)];
      for (const [i, bytes] of cases.entries()) {
        const path = join(dir, `音-${i}.mp4`);
        await writeFile(path, bytes);
        expect(await mp4Stss.read(path)).toEqual(i ? null : [0, 1000, 3000]);
      }
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
