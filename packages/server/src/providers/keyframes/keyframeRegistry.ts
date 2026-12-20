import type { KeyframeReader } from './KeyframeReader.js';
import { matroskaCues } from './matroskaCues.js';
import { mp4Stss } from './mp4Stss.js';

/** Registered keyframe readers, tried in order. */
export const keyframeReaders: readonly KeyframeReader[] = [matroskaCues, mp4Stss];

/** The first reader that handles this container, or null (no keyframe index: the caller transcodes). */
export function keyframeReaderFor(container: string | null, readers: readonly KeyframeReader[] = keyframeReaders): KeyframeReader | null {
  if (!container) return null;
  return readers.find((reader) => reader.supports(container)) ?? null;
}

/** Keyframe times (ms) of the file, or null when no reader handles the container or the index is unusable. */
export async function readKeyframes(path: string, container: string | null, readers: readonly KeyframeReader[] = keyframeReaders): Promise<number[] | null> {
  const reader = keyframeReaderFor(container, readers);
  return reader ? reader.read(path) : null;
}
