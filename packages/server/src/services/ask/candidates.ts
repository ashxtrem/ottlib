import type { AskStart } from '@ottlib/shared/ask';
import { askLimits } from '../../config/ask.js';
import type { Group } from '../catalogGrouping.js';
import { normalize } from '../catalogProjection.js';
import { facts, satisfies, type Criteria } from './criteria.js';
import type { Taste } from './profileMemory.js';

const stopWords = new Set(('a an and are as at be but can do for from get give has have i in is it its just like me more ' +
  'movie movies film films my of on or please recommend recommendations show shows something some suggest that the this to tonight ' +
  'want watch we what with would you').split(' '));
const terms = (text: string) => new Set(normalize(text).split(' ').filter(t => t.length > 1 && !stopWords.has(t)));
const overlap = (left: Set<string>, right: Set<string>) => [...left].filter(w => right.has(w)).length;
const clean = (text: string, limit: number) => text.replace(/[\p{C}]/gu, ' ').trim().slice(0, limit);
const compact = (items: string[]) => items.slice(0, 4).map(name => clean(name, 60));

export interface Candidate {
  group: Group;
  card: Record<string, unknown>;
}

/** Opaque per-run references are the only link between the model and a file. */
export function candidates(groups: Group[], input: AskStart, hard: Criteria, preferred: Criteria, taste: Taste, seed?: string) {
  const query = normalize(input.text);
  const keywords = terms(input.text);
  const votes = new Map(taste.votes.map(v => [v.key, v.vote]));
  const match = (t: string) => t.length > 2 && (' ' + query + ' ').includes(' ' + normalize(t) + ' ');
  const reference = seed ? groups.find(g => normalize(g.item.title) === normalize(seed))
    : /\b(like|similar|along the lines of)\b/i.test(input.text)
      ? groups.filter(g => match(g.item.title)).sort((a, b) => b.item.title.length - a.item.title.length)[0] : undefined;
  const similar = new Set(reference?.item.genres);
  const attributes = terms(reference?.item.overview ?? '');
  const pool = [];
  for (const group of groups) {
    const { item } = group;
    if (group === reference || votes.get(item.key) === 'dislike') continue;
    const f = facts(group);
    if (!satisfies(f, hard)) continue;
    const name = normalize(item.title);
    const details = terms([item.title, ...f.genres, ...f.cast, ...f.directors].join(' '));
    const overview = terms(item.overview ?? '');
    let score = overlap(keywords, details) * 5 + overlap(keywords, overview) + overlap(attributes, overview) * .6;
    score += f.genres.filter(g => similar.has(g)).length * 4;
    if (query === name || match(item.title)) score += 35;
    if ([...f.cast, ...f.directors].some(match)) score += 15;
    if (satisfies(f, preferred)) score += 3;
    if (taste.personalize) {
      score += Number(item.inList) * 2 - Number(item.watched) * 3;
      if (votes.get(item.key) === 'like') score += 2;
    }
    score += (item.rating ?? 0) / 5;
    pool.push({ group, score });
  }
  pool.sort((a, b) => b.score - a.score || b.group.selected.added.localeCompare(a.group.selected.added)
    || a.group.item.title.localeCompare(b.group.item.title));
  // Keep the strongest matches, then rotate through genres to leave room for less common interests.
  const order = pool.slice(0, Math.floor(askLimits.candidateCount * .65));
  const buckets = new Map<string, typeof pool>();
  for (const row of pool.slice(order.length)) {
    const genre = row.group.item.genres[0] ?? '';
    if (!buckets.has(genre)) buckets.set(genre, []);
    buckets.get(genre)!.push(row);
  }
  for (let i = 0; order.length < askLimits.candidateCount && order.length < pool.length; i++) {
    for (const rows of buckets.values()) if (rows[i]) order.push(rows[i]);
  }
  const result = new Map<string, Candidate>();
  let bytes = 2;
  for (const { group } of order) {
    if (result.size === askLimits.candidateCount) break;
    const ref = 'c' + (result.size + 1);
    const { item } = group;
    const f = facts(group);
    const card = {
      ref, title: clean(item.title, 140), kind: f.kind, year: f.year, genres: compact(f.genres), rating: f.rating,
      minutes: f.minutes ? Math.ceil(f.minutes) : null, audio: f.audio && compact(f.audio), hdr: f.hdr,
      quality: f.quality, cast: compact(f.cast), directors: compact(f.directors), overview: clean(item.overview ?? '', 260),
      ...(taste.personalize ? { watched: item.watched, inList: item.inList } : {})
    };
    const size = Buffer.byteLength(JSON.stringify(card)) + 1;
    if (bytes + size > askLimits.candidateBytes) continue;
    bytes += size;
    result.set(ref, { group, card });
  }
  return result;
}
