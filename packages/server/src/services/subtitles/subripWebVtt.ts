import { createReadStream } from 'node:fs';
import { subtitleLimits } from '../../config/subtitles.js';
import { decodeSubtitleText } from './subtitleFile.js';

export class SubtitleFormatError extends Error {}

const timestamp = '(\\d+:[0-5]\\d:[0-5]\\d[,.]\\d{3})';
const timing = new RegExp(`^\\s*${timestamp}\\s*-->\\s*${timestamp}(?:\\s+X1:\\d+\\s+X2:\\d+\\s+Y1:\\d+\\s+Y2:\\d+)?\\s*$`, 'i');

function milliseconds(value: string): number {
  const [hours, minutes, seconds, fraction] = value.split(/[:,.]/).map(Number);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + fraction;
}

function vttTimestamp(value: string): string {
  return value.replace(',', '.').padStart(12, '0');
}

export function subripToWebVtt(bytes: Buffer): string {
  let text: string;
  try {
    text = decodeSubtitleText(bytes);
  } catch (error) {
    throw new SubtitleFormatError(error instanceof Error ? error.message : 'Could not read the subtitle text');
  }
  const cues = text.trim().split(/\n(?:[^\S\n]*\n)+/).map((block) => {
    const lines = block.split('\n');
    if (/^\s*\d+\s*$/.test(lines[0])) lines.shift();
    const range = timing.exec(lines.shift() ?? '');
    const payload = lines.join('\n');
    if (!range || !payload.trim() || payload.includes('\0')) throw new SubtitleFormatError('Invalid SubRip cue');
    const start = milliseconds(range[1]);
    const end = milliseconds(range[2]);
    if (!Number.isSafeInteger(end) || start >= end) throw new SubtitleFormatError('Invalid SubRip cue timing');
    return { start, text: `${vttTimestamp(range[1])} --> ${vttTimestamp(range[2])}\n${payload.replace(/-->/g, '--&gt;')}` };
  });
  cues.sort((left, right) => left.start - right.start);
  return `WEBVTT\n\n${cues.map((cue) => cue.text).join('\n\n')}\n`;
}

export async function readSubripAsWebVtt(path: string): Promise<string> {
  // The end offset is inclusive, permitting one extra byte to detect overly large files.
  const chunks: Buffer[] = [];
  for await (const chunk of createReadStream(path, { end: subtitleLimits.maxBytes })) chunks.push(chunk);
  return subripToWebVtt(Buffer.concat(chunks));
}
