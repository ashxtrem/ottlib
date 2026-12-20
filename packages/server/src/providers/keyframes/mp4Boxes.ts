import type { FileHandle } from 'node:fs/promises';
import { keyframeLimits } from '../../config/keyframes.js';

export function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Unsupported or damaged MP4 index');
}

function box(header: Buffer, remaining: number) {
  const type = header.toString('latin1', 4, 8);
  const short = header.readUInt32BE();
  const length = short === 1 ? Number(header.readBigUInt64BE(8)) : short || remaining;
  const prefix = short === 1 ? 16 : 8;
  requireValid(length >= prefix && length <= remaining);
  return { type, length, prefix };
}

export function children(parent: Buffer) {
  const boxes = new Map<string, Buffer[]>();
  for (let offset = 0, count = 0; offset < parent.length; count++) {
    requireValid(count < 256 && parent.length - offset >= 8);
    const { type, length, prefix } = box(parent.subarray(offset), parent.length - offset);
    const group = boxes.get(type) ?? [];
    group.push(parent.subarray(offset + prefix, offset + length));
    boxes.set(type, group);
    offset += length;
  }
  return boxes;
}

export function one(boxes: ReturnType<typeof children>, type: string): Buffer {
  const group = boxes.get(type);
  requireValid(group?.length === 1);
  return group[0];
}

async function read(file: FileHandle, position: number, size: number) {
  const buffer = Buffer.alloc(size);
  const result = await file.read(buffer, 0, size, position);
  requireValid(result.bytesRead === size);
  return buffer;
}

export interface MediaRange { start: number; end: number }

/** Skip media payloads even when moov follows a multi-gigabyte mdat. */
export async function movieIndex(file: FileHandle) {
  const { size } = await file.stat();
  requireValid(Number.isSafeInteger(size));
  let movie: Buffer | undefined;
  let media: MediaRange | undefined;
  for (let offset = 0, count = 0; offset < size; count++) {
    requireValid(count < keyframeLimits.maxTopLevelElements && size - offset >= 8);
    const header = await read(file, offset, Math.min(16, size - offset));
    const { type, length, prefix } = box(header, size - offset);
    requireValid(type !== 'moof');
    if (type === 'moov') {
      requireValid(!movie && length <= keyframeLimits.maxElementBytes);
      movie = await read(file, offset + prefix, length - prefix);
    }
    if (type === 'mdat') {
      requireValid(!media && length > prefix);
      media = { start: offset + prefix, end: offset + length };
    }
    offset += length;
  }
  requireValid(movie && media);
  return { movie, media };
}
