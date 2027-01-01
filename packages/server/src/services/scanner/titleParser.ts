import { basename, dirname, extname } from 'node:path';
import { episodeTags, releaseNotes, releaseTags, releaseYearLowerBound, releaseYearUpperBoundOffset, trackMetadata } from '../../config/defaults.js';

const emptyBrackets = /[[({]\s*[)\]}]/g;
const leadingTrackNumber = /^0\d{1,2}[\s._-]+(?=\S)/;
const genericTitles = new Set(['movie', 'video', 'sample', 'untitled']);

export interface ParsedTitle { title: string; year: number | null }

export function parseTitle(filePath: string): ParsedTitle {
  const fileName = basename(filePath, extname(filePath));
  const parsed = parseReleaseName(fileName);
  if (parsed.title && !genericTitles.has(parsed.title.toLowerCase())) return parsed;
  const fallback = basename(dirname(filePath)).replace(/[._-]+/g, ' ').trim();
  return { ...parsed, title: fallback || parsed.title || 'Untitled' };
}

function findYear(raw: string) {
  const latest = new Date().getFullYear() + releaseYearUpperBoundOffset;
  let candidate: { year: number; index: number } | undefined;
  for (const match of raw.matchAll(/\(\s*(\d{4})\s*\)|\[\s*(\d{4})\s*\]|\b(\d{4})\b/g)) {
    const year = Number(match[1] ?? match[2] ?? match[3]);
    // A leading number (1917, 2001) belongs to the title.
    if (!match.index || year < releaseYearLowerBound || year > latest) continue;
    if (match[1] || match[2]) return { year, index: match.index };
    const after = raw.slice(match.index + 4).replace(/^[\s([{]+/, '');
    if (!after || after.search(releaseTags) === 0 || after.search(episodeTags) === 0 || releaseNotes.test(after)) {
      candidate = { year, index: match.index };
    }
  }
  return candidate;
}

export function parseReleaseName(name: string): ParsedTitle {
  // Numbered tracks can end in a separate " - <category> YYYY Eng Subs" field.
  const track = leadingTrackNumber.test(name) ? name.replace(leadingTrackNumber, '').replace(trackMetadata, ' ') : name;
  const raw = track.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const release = findYear(raw);
  const beforeYear = raw.slice(0, release?.index);
  const tag = beforeYear.search(releaseTags);
  const title = (tag > 0 ? beforeYear.slice(0, tag) : beforeYear)
    .replace(episodeTags, '').replace(emptyBrackets, '').replace(/[\s([{]+$/, '').replace(/\s+/g, ' ').trim();
  return { title: title || raw || 'Untitled', year: release?.year ?? null };
}
