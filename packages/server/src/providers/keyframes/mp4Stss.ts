import { open } from 'node:fs/promises';
import { keyframeLimits } from '../../config/keyframes.js';
import { copySeekLeadMs } from '../../config/transcode.js';
import type { KeyframeReader } from './KeyframeReader.js';
import { KeyframeCache } from './keyframeCache.js';
import { children, movieIndex, one, requireValid, type MediaRange } from './mp4Boxes.js';

type Boxes = ReturnType<typeof children>;

function clock(header: Buffer) {
  // Support version 0 only. Unknown durations and extended timing require fallback.
  requireValid(header.readUInt32BE() === 0);
  const scale = header.readUInt32BE(12);
  const duration = header.readUInt32BE(16);
  requireValid(scale && duration && duration !== 0xffffffff);
  return { scale, duration, ms: duration * 1000 / scale };
}

function table(boxes: Boxes, name: string, width: number) {
  const data = one(boxes, name);
  const count = data.readUInt32BE(4);
  requireValid(data.readUInt32BE() === 0 && count > 0 && data.length === 8 + count * width);
  return { count, at: (index: number, field = 0) => data.readUInt32BE(8 + width * index + field * 4) };
}

/** Cross-check sample counts against actual chunk extents, including the final sample. */
function validateChunks(boxes: Boxes, media: MediaRange) {
  const sizes = one(boxes, 'stsz');
  const fixed = sizes.readUInt32BE(4);
  const samples = sizes.readUInt32BE(8);
  requireValid(samples > 0 && samples <= 2_000_000 && sizes.readUInt32BE() === 0);
  requireValid(sizes.length === 12 + (fixed ? 0 : samples * 4));
  const wide = boxes.has('co64');
  requireValid(wide !== boxes.has('stco'));
  const offsets = table(boxes, wide ? 'co64' : 'stco', wide ? 8 : 4);
  const chunks = table(boxes, 'stsc', 12);
  requireValid(offsets.count <= samples && chunks.at(0) === 1);
  let sample = 0;
  let end = media.start;
  for (let row = 0; row < chunks.count; row++) {
    const first = chunks.at(row);
    const limit = row + 1 === chunks.count ? offsets.count + 1 : chunks.at(row + 1);
    const amount = chunks.at(row, 1);
    requireValid(first < limit && limit <= offsets.count + 1 && amount > 0 && chunks.at(row, 2) === 1);
    for (let i = first - 1; i < limit - 1; i++) {
      const start = wide ? offsets.at(i) * 2 ** 32 + offsets.at(i, 1) : offsets.at(i);
      requireValid(start >= end && start < media.end && sample + amount <= samples);
      end = start;
      for (let n = 0; n < amount; n++, sample++) {
        const bytes = fixed || sizes.readUInt32BE(12 + 4 * sample);
        requireValid(bytes);
        end += bytes;
      }
      requireValid(end <= media.end);
    }
  }
  requireValid(sample === samples);
  return samples;
}

function* expandRuns(boxes: Boxes, name: string, samples: number) {
  const runs = table(boxes, name, 8);
  let left = samples;
  for (let i = 0; i < runs.count; i++) {
    const count = runs.at(i);
    const value = runs.at(i, 1);
    requireValid(count && count <= left && (name === 'ctts' || value > 0));
    left -= count;
    for (let j = 0; j < count; j++) yield value;
  }
  requireValid(!left);
  return 0;
}

function syncTimes(boxes: Boxes, media: MediaRange, timing: ReturnType<typeof clock>, shift: number) {
  const sync = table(boxes, 'stss', 4);
  requireValid(sync.count <= 32_768 && sync.at(0) === 1);
  const samples = validateChunks(boxes, media);
  const offsets = boxes.has('ctts') ? expandRuns(boxes, 'ctts', samples) : null;
  const result: number[] = [];
  let dts = 0;
  let index = 0;
  let boundary = 0;
  let highest = -1;
  for (const delta of expandRuns(boxes, 'stts', samples)) {
    const pts = dts + (offsets?.next().value ?? 0) - shift;
    requireValid(pts >= boundary && pts < timing.duration);
    index++;
    if (result.length < sync.count && index === sync.at(result.length)) {
      requireValid(pts > highest && (result.length || pts === 0));
      boundary = pts;
      const ms = Math.round(pts * 1000 / timing.scale);
      const gap = ms - (result.at(-1) ?? 0);
      // A seek just beyond the previous keyframe must still precede this decode timestamp.
      if (result.length) {
        const decodeMs = (dts - shift) * 1000 / timing.scale;
        requireValid(decodeMs > result[result.length - 1] + copySeekLeadMs + 1);
      }
      requireValid(gap <= keyframeLimits.maxAverageGapMs);
      result.push(ms);
    }
    highest = Math.max(highest, pts);
    dts += delta;
    requireValid(dts <= timing.duration);
  }
  requireValid(!offsets || offsets.next().done);
  const tail = timing.ms - result[result.length - 1];
  requireValid(result.length === sync.count && dts === timing.duration && tail >= 1 && tail <= keyframeLimits.maxAverageGapMs);
  return result;
}

/** Check the AVCDecoderConfigurationRecord framing without decoding the video bitstream. */
function validateAvcConfig(data: Buffer) {
  requireValid(data.length >= 7 && data[0] === 1 && data[4] === 0xff && (data[5] & 0xe0) === 0xe0);
  let pos = 6;
  function parameterSets(count: number, kind: number) {
    requireValid(count > 0);
    for (let i = 0; i < count; i++) {
      const length = data.readUInt16BE(pos);
      pos += 2;
      requireValid(length >= (kind === 7 ? 5 : 2) && pos + length <= data.length);
      requireValid((data[pos] & 0x9f) === kind);
      pos += length;
    }
  }
  parameterSets(data[5] & 31, 7);
  parameterSets(data.readUInt8(pos++), 8);
  if (pos < data.length) {
    // Optional chroma format, bit depths and sequence parameter set extensions.
    requireValid([100, 110, 122, 144].includes(data[1]) && data.length >= pos + 4);
    requireValid((data[pos] & 0xfc) === 0xfc && (data[pos + 1] & 0xf8) === 0xf8 && (data[pos + 2] & 0xf8) === 0xf8);
    const extensions = data[pos + 3];
    pos += 4;
    if (extensions) parameterSets(extensions, 13);
  }
  requireValid(pos === data.length);
}

export function parseMp4Index(movie: Buffer, media: MediaRange): number[] | null {
  try {
    const root = children(movie);
    requireValid(!root.has('mvex'));
    const film = clock(one(root, 'mvhd'));
    for (const track of root.get('trak') ?? []) {
      const boxes = children(track);
      const mdia = children(one(boxes, 'mdia'));
      if (one(mdia, 'hdlr').readUInt32BE(8) !== 0x76696465) continue; // vide
      const timing = clock(one(mdia, 'mdhd'));
      requireValid(Math.abs(film.ms - timing.ms) <= 1);
      let shift = 0;
      if (boxes.has('edts')) {
        // Accept only a single, full-length, normal-rate edit cancelling B-frame delay.
        const edit = table(children(one(boxes, 'edts')), 'elst', 12);
        requireValid(edit.count === 1 && edit.at(0) === film.duration && edit.at(0, 2) === 65536);
        shift = edit.at(0, 1);
        requireValid(shift < 0x80000000 && shift < timing.duration);
      }
      const tables = children(one(children(one(mdia, 'minf')), 'stbl'));
      const description = one(tables, 'stsd');
      requireValid(description.readBigUInt64BE() === 1n);
      const avc = one(children(description.subarray(8)), 'avc1');
      requireValid(avc.length >= 78 && avc.readUInt16BE(6) === 1);
      validateAvcConfig(one(children(avc.subarray(78)), 'avcC'));
      return syncTimes(tables, media, timing, shift);
    }
  } catch { return null; }
  return null;
}

const cache = new KeyframeCache(keyframeLimits.cacheEntries);

export const mp4Stss: KeyframeReader = {
  name: 'mp4Stss',
  supports: (container) => container.trim().toLowerCase() === 'mp4',
  read: (path) => cache.getOrRead(path, async () => {
    const file = await open(path, 'r');
    try {
      const { movie, media } = await movieIndex(file);
      return parseMp4Index(movie, media);
    } finally { await file.close(); }
  }).catch(() => null),
};
