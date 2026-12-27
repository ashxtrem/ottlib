import { z } from 'zod';
import { formatMediaLanguage, formatResolution } from '@ottlib/shared';
import type { AskStart } from '@ottlib/shared/ask';
import type { Group } from '../catalogGrouping.js';
import { normalize } from '../catalogProjection.js';

const term = z.string().trim().min(1).max(100).regex(/^[^\p{C}]+$/u);
const year = z.number().int().min(1800).max(2200);
export const criteriaSchema = z.object({
  kind: z.enum(['movie', 'series']).optional(), unwatched: z.boolean().optional(),
  maxMinutes: z.number().positive().max(1440).optional(), minYear: year.optional(), maxYear: year.optional(),
  minRating: z.number().min(0).max(10).optional(), genre: term.optional(), avoidGenres: z.array(term).max(10).optional(),
  audio: term.optional(), quality: term.optional(), hdr: z.boolean().optional(), actor: term.optional(), director: term.optional(),
  libraryOnly: z.boolean().optional()
}).strict();
export type Criteria = z.infer<typeof criteriaSchema>;

export function requiresLocalCopy(c: Criteria) {
  return !!c.audio || !!c.quality || c.hdr !== undefined;
}

const durations = /\b(under|less than|shorter than|at most|no longer than|up to|within|max(?:imum)?(?: of)?)?\s*(\d{1,3}(?:\.\d+)?|an?|one|two|three)\s*(hours?|hrs?|h|minutes?|mins?|m)\b(?:\s*(?:and\s+)?(\d{1,2})\s*(?:minutes?|mins?|m)\b)?(?:\s*(or (?:less|shorter)|max(?:imum)?))?/i;
const soft = /\b(prefer(?:ably)?|ideally|if possible|would be nice|roughly|around)\b/i;
const numberWords: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3 };
const genres = /\b(action|adventure|animation|comed(?:y|ies)|crime|documentar(?:y|ies)|drama|family|fantasy|history|horror|myster(?:y|ies)|romance|sci[ -]?fi|science fiction|thriller|war|western)s?\b/gi;
const language = /\b(english|hindi|tamil|telugu|malayalam|kannada|punjabi|marathi|bengali|german|spanish|french|italian|japanese|korean|portuguese|russian|chinese)\b(?!\s+(?:subtitles?|subs?|captions?))/i;
const extras: Record<string, string> = { kn: 'kannada', kan: 'kannada', pa: 'punjabi', pan: 'punjabi', mr: 'marathi', mar: 'marathi' };
const audioName = (code: string) => extras[code.toLowerCase()] ?? formatMediaLanguage(code).toLowerCase();

function genreName(value: string) {
  const name = normalize(value).replace(/ies$/, 'y').replace(/s$/, '');
  return /^(sci fi|scifi|science fiction)$/.test(name) ? 'science fiction' : name;
}

function maximum(text: string) {
  const m = durations.exec(text);
  if (!m || !(m[1] || m[5])) return;
  const minutes = (numberWords[m[2]] ?? Number(m[2])) * (m[3].startsWith('h') ? 60 : 1) + Number(m[4] ?? 0);
  return /^(under|less than|shorter than)$/.test(m[1]) ? minutes - 0.00001 : minutes;
}

// Only turn an unambiguous credit into a hard filter. Leave comparisons and alternatives to ranking.
function credit(clause: string, phrase: RegExp) {
  const match = phrase.exec(clause);
  if (!match || /\b(?:not|avoid|except|without|like|similar to)\s+$/.test(clause.slice(0, match.index))) return;
  const rest = clause.slice(match.index + match[0].length);
  const name = rest.split(/[,()]|\s+(?:and|with|in|from|under|before|after|since|between|for|that|which|on|rated|as|please)\b/)[0].trim();
  if (/\b(?:or|any|anyone|someone|a|an|the|my)\b/.test(name) || name.length > 100) return;
  if (/^[\p{L}\p{M}'’-]+(?:\s+[\p{L}\p{M}'’-]+){1,4}$/u.test(name)) return name;
}

export function interpret(input: AskStart) {
  const text = input.text.toLowerCase();
  const hard: Criteria = {};
  const preferred: Criteria = {};
  hard.libraryOnly = !input.scopes.includes('discover') ||
    /\b(?:library only|only (?:from|in) (?:my |our |the )?library|nothing outside|no (?:outside|external|discovery)|only (?:things )?i own)\b/.test(text) ||
    /\b(?:from|in) (?:my|our) library\b/.test(text) && !/\b(outside|discover|elsewhere|external|download|not in)\b/.test(text);
  hard.unwatched = input.unwatched || /\b(?:unwatched|unseen|haven['’]?t (?:seen|watched)|not watched|never seen)\b/.test(text);
  const movie = /\b(?:movies?|films?)\b/.test(text);
  const series = /\b(?:series|tv shows?|shows(?! me)|sitcoms?)\b/.test(text);
  if (movie !== series) hard.kind = movie ? 'movie' : 'series';
  for (const clause of text.split(/[;!?]|\.(?!\d)|\bbut\b|,\s*(?=prefer|ideally|if possible|roughly|around)/)) {
    let avoidList = false;
    const result = soft.test(clause) ? preferred : hard;
    const actor = credit(clause, /\b(?:starring|featuring)\s+/);
    const director = credit(clause, /\bdirected by\s+/);
    if (actor) result.actor = actor;
    if (director) result.director = director;
    const maxMinutes = maximum(clause);
    if (maxMinutes !== undefined) result.maxMinutes = maxMinutes;
    const period = /\b(?:(after|since|before|from|in|between)\s+)?((?:18|19|20)\d\d)(s|(?:\s*(?:to|and|-)\s*)((?:18|19|20)\d\d))?\b/.exec(clause);
    if (period && (period[1] || period[3])) {
      const start = Number(period[2]);
      if (period[1] !== 'before') result.minYear = start + Number(period[1] === 'after');
      if (period[1] !== 'after' && period[1] !== 'since') result.maxYear = period[4] ? Number(period[4])
        : start + (period[3] === 's' ? 9 : period[1] === 'before' ? -1 : 0);
    }
    const quality = /\b(4k|2160p|1440p|1080p|720p|480p)\b/.exec(clause);
    if (quality) result.quality = quality[1] === '2160p' ? '4k' : quality[1];
    if (/\bhdr\b/.test(clause)) result.hdr = !/\b(no|without|avoid) hdr\b/.test(clause);
    const spoken = language.exec(clause);
    if (spoken && !/\b(?:subtitles?|subs?|captions?) (?:in )?$/.test(clause.slice(0, spoken.index)) &&
      !/\bor\b/.test(clause.replace(/or (?:less|shorter)/, ''))) result.audio = spoken[1];
    const rating = /\b(?:rated?|rating(?: of)?)\s*(?:(at least|above|over)\s*)?(\d(?:\.\d)?|10)\b/.exec(clause);
    if (rating) result.minRating = Number(rating[2]) + (rating[1] === 'above' || rating[1] === 'over' ? .00001 : 0);
    const wanted: string[] = [];
    let last = 0;
    for (const match of clause.matchAll(genres)) {
      const before = clause.slice(0, match.index);
      const between = before.slice(last);
      last = match.index! + match[0].length;
      avoidList = /\b(?:no|avoid|without|skip|not|hate|exclude|dislike)(?: any)?\s*$/.test(between)
        || avoidList && /^(?:\s|,|and\b|or\b|&|nor\b)*$/.test(between);
      if (avoidList) {
        (result.avoidGenres ??= []).push(genreName(match[1]));
      } else if (!/\b(?:like|love|enjoy|more like|akin to|as)\s*$/.test(before) &&
          !(match[1] === 'family' && /\b(?:with|for)(?: my| the| our)?\s*$/.test(before))) {
        wanted.push(genreName(match[1]));
      }
    }
    if (wanted.length === 1 && !/\b(?:similar|like)\b/.test(clause)) result.genre = wanted[0];
  }
  return { hard, preferred };
}

export interface Facts {
  kind: 'movie' | 'series'; year: number | null; rating: number | null; genres: string[];
  minutes: number | null; cast: string[]; directors: string[]; audio?: string[];
  quality?: string | null; hdr?: boolean; watched?: boolean;
}

export function facts({ item, selected: file }: Group): Facts {
  return {
    kind: item.kind === 'movie' ? 'movie' : 'series', year: item.year, rating: item.rating, genres: item.genres,
    minutes: file.duration && file.duration > 0 ? file.duration / 60000 : file.runtime,
    cast: JSON.parse(file.cast_json ?? '[]'), directors: JSON.parse(file.directors_json ?? '[]'),
    audio: file.languages?.split(',').map(audioName), quality: formatResolution(file.height)?.toLowerCase(),
    hdr: file.hdr ? true : file.height ? false : undefined, watched: item.watched
  };
}

export function satisfies(f: Facts, c: Criteria) {
  if (c.kind && c.kind !== f.kind || c.unwatched && f.watched ||
      c.maxMinutes !== undefined && (!f.minutes || f.minutes <= 0 || f.minutes > c.maxMinutes) ||
      c.minYear && (!f.year || f.year < c.minYear) || c.maxYear && (!f.year || f.year > c.maxYear) ||
      c.minRating !== undefined && (f.rating === null || f.rating < c.minRating) ||
      c.audio && !f.audio?.includes(audioName(c.audio)) ||
      c.quality && f.quality !== c.quality.toLowerCase().replace('2160p', '4k') ||
      c.hdr !== undefined && f.hdr !== c.hdr) return false;
  if (c.actor && !f.cast.some(name => normalize(name) === normalize(c.actor!)) ||
      c.director && !f.directors.some(name => normalize(name) === normalize(c.director!))) return false;
  const tags = f.genres.flatMap(genre => genre.split(' & ').map(genreName));
  if (c.genre && !tags.includes(genreName(c.genre))) return false;
  return !c.avoidGenres?.length || tags.length > 0 && !c.avoidGenres.some(genre => tags.includes(genreName(genre)));
}
