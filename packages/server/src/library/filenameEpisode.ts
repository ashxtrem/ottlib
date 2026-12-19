import { basename, extname } from 'node:path';

const coordinatePattern = /\b(?:s(\d{1,2})[ ._-]?e(\d{1,3})|(\d{1,2})x(\d{2,3})|season[ ._-]?(\d{1,2})[ ._-]+episode[ ._-]?(\d{1,3}))(?!\d)/gi;
const additionalEpisodePattern = /^[ ._]*(?:e\d|x\d|(?:[-–—+&,/]|to\b|and\b)[ ._]*(?:(?:s\d+[ ._-]?)?e(?:p(?:isode)?[ ._-]?)?)?\d{1,3}(?!\d|[a-z]))/i;
const episodeHintPattern = /\b(?:s\d{1,2}[ ._-]?e\d|\d{1,2}x\d{2,3}\b|season[ ._-]?\d|episode[ ._-]?\d)/i;

/** undefined means no episode hint, null means the filename does not identify a single episode. */
export function filenameEpisode(filename: string): { season: number; episode: number } | null | undefined {
  const stem = basename(filename, extname(filename)).replaceAll('_', '.');
  const matches = [...stem.matchAll(coordinatePattern)];
  if (matches.length === 0) return episodeHintPattern.test(stem) ? null : undefined;
  const [match] = matches;
  if (matches.length !== 1 || additionalEpisodePattern.test(stem.slice(match.index! + match[0].length))) return null;
  const episode = Number(match[2] ?? match[4] ?? match[6]);
  return episode > 0 ? { season: Number(match[1] ?? match[3] ?? match[5]), episode } : null;
}

export function displayMovieTitle(row: { title_override: string | null; metadata_title: string | null; parsed_title: string; raw_filename: string; metadata_status: string }): string {
  const title = row.title_override ?? row.metadata_title ?? row.parsed_title;
  if (row.metadata_status === 'matched' || filenameEpisode(title + '.video')) return title;
  const episode = filenameEpisode(row.raw_filename);
  return episode ? title + ' · S' + String(episode.season).padStart(2, '0') + 'E' + String(episode.episode).padStart(2, '0') : title;
}
