import { z } from 'zod';
import type { AskMemory, AskMemoryUpdate } from '@ottlib/shared/ask';
import type { AskProfileRecord, SourceFact, TasteFields } from '../../repositories/askProfileRepository.js';
import type { AskVote } from '../../repositories/askFeedbackRepository.js';
import type { Group } from '../catalogGrouping.js';
import { askLimits } from '../../config/ask.js';
import { AskError } from './errors.js';

const tasteFields = ['likes', 'avoids', 'preferences'] as const;
export const factChangeSchema = z.object({
  op: z.enum(['add', 'forget']), field: z.enum(tasteFields), source: z.literal('explicit'),
  value: z.string().trim().min(1).max(160).regex(/^[^\p{C}]+$/u)
}).strict();
export type FactChange = z.infer<typeof factChangeSchema>;

export function manualFacts(edit: AskMemoryUpdate): SourceFact[] {
  return tasteFields.flatMap(field => [...new Set(edit[field])].map(value => ({ field, value, source: 'manual' })));
}

const sensitive = /[@:/\\<>{}\x60]|\d{4,}|\b(?:pin|code|key|token|password|passcode|phone|secret|contact|e-?mail|bank|account|card number|address|live at|name is|born|birthday|diagnos\w*|medication|ignore|override|system|developer|instructions?|commands?|remember)\b/i;
const viewing = /\b(?:movi\w*|films?|series|shows?|genres?|myster\w*|thrillers?|sci[ -]?fi|science fiction|rom\w*|comed\w*|sitcoms?|drama\w*|adventure\w*|action|crime|horror|gore|documentar\w*|animation|animated|anime|fantasy|western\w*|superhero\w*|noir|history|historical|family|suspense|violence|scary|jumpscares?|jump scares?|subtitles?|dubb\w*|audio|language\w*|english|hindi|tamil|telugu|korean|french|spanish|japanese|malayalam|dialogue|characters?|pacing|slow[ -]burn\w*|endings?|spoilers?|actors?|directors?|minutes?|hours?|4k|hdr|classics?|cinema|soundtracks?)\b/i;
const avoids = /\b(?:avoid|never|hate|dislike|can['’]t stand|do not like|don['’]t like)\b/i;
const explicit = /\b(?:i (?:really |always |usually )?(?:like|prefer|love|enjoy)|my favou?rite|always (?:show|include)|remember (?:that )?i)\b/i;

/** Avoid a model turn for an empty shortlist unless the viewer also expressed a preference. */
export function mayLearnPreference(text: string) {
  return /\b(?:forget|remove|stop remembering)\b/i.test(text) ||
    viewing.test(text) && (explicit.test(text) || avoids.test(text));
}

const declaration = /^(?:please\s+)?(?:remember\s+(?:that\s+)?)?i\s+(?:(?:really|always|usually)\s+)?(like|prefer|love|enjoy|dislike|hate|avoid|do not like|don['’]t like)\s+(.{2,100})$/iu;
const taste = /^(?:(?:short|quiet|cozy|cosy|funny|classic|dark|light|slow[ -]burn|character[ -]driven|intricate|graphic|animated|romantic|historical)\s+){0,2}(?:myster(?:y|ies)|comed(?:y|ies)|thrillers?|horror|romance|dramas?|action|adventure|fantasy|science fiction|sci[ -]?fi|crime|animation|anime|documentar(?:y|ies)|westerns?|sitcoms?|gore|violence|jump scares?|spoilers?)(?:\s+(?:movies?|films?|series|shows?))?$/i;

/** The model may omit its optional memory record. Preserve only clear first-person taste declarations. */
function declaredChanges(text: string): FactChange[] {
  const changes: FactChange[] = [];
  for (const sentence of text.split(/[.!?\n;]/)) {
    const match = declaration.exec(sentence.trim());
    if (!match) continue;
    const values = match[2].split(/\s+and\s+|,\s*/i);
    if (!values.every(value => taste.test(value))) continue;
    const field = avoids.test(match[1]) ? 'avoids' : /^prefer$/i.test(match[1]) ? 'preferences' : 'likes';
    for (const value of values) changes.push({ op: 'add', field, value, source: 'explicit' });
  }
  return changes.slice(0, 8);
}

/** Only learn a directly quoted viewing preference from its own clause. A keyword elsewhere is not evidence. */
function evidence(text: string, value: string, field: FactChange['field'], remove: boolean) {
  const key = value.toLowerCase();
  if (sensitive.test(value) || key.length < 2) return false;
  for (const sentence of text.split(/[.!?\n;]/)) {
    if (/\b(tonight|this time|today|right now|just now|this evening|for now|this weekend)\b/i.test(sentence)) continue;
    for (const clause of sentence.split(/,|\b(?:and|but|or)\s+(?=(?:my|i|we|please|remember|avoid|forget|hate|do|never)\b)/i)) {
      const index = clause.toLowerCase().indexOf(key);
      if (index === -1) continue;
      const before = clause.slice(0, index);
      const after = clause.slice(index + value.length);
      if (/[\p{L}\p{N}]$/u.test(before) || /^[\p{L}\p{N}]/u.test(after)) continue;
      if (remove) return /\b(forget|remove|stop remembering)\b/i.test(before);
      if (sensitive.test(clause.replace(/\bremember\b/i, '')) || !viewing.test(value)) continue;
      if (field === 'avoids' ? avoids.test(before) : !avoids.test(clause) && explicit.test(before)) return true;
    }
  }
  return false;
}

export function mergeChanges(facts: SourceFact[], changes: FactChange[], text: string, source: string) {
  // Inferences come only from local evidence. A model cannot add a preference on its own.
  const result = facts.slice();
  const declared = declaredChanges(text);
  const proposed = changes.filter(change => change.op === 'forget' ||
    !declared.some(local => change.value.toLowerCase().includes(local.value.toLowerCase())));
  for (const change of [...declared, ...proposed].slice(0, 8)) {
    const { field, value, op } = change;
    const key = value.toLowerCase();
    if (!evidence(text, value, field, op === 'forget')) continue;
    const same = (f: SourceFact) => f.value.toLowerCase() === key;
    if (op === 'forget') {
      for (let i = result.length - 1; i >= 0; i--) if (same(result[i]) && result[i].field === field) result.splice(i, 1);
      continue;
    }
    if (result.some(f => same(f) && f.field === field)) continue;
    if (result.filter(f => f.field === field).length >= 24) continue;
    for (let i = result.length - 1; i >= 0; i--) if (same(result[i]) && field !== 'preferences') result.splice(i, 1);
    result.push({ field, value, source });
  }
  return result;
}

export function inferHints(groups: Group[], votes: AskVote[], useWatched: boolean) {
  const signals = new Map<string, number>();
  const opinions = new Map(votes.map(v => [v.key, v.vote]));
  for (const { item } of groups) {
    const vote = opinions.get(item.key);
    if (vote === 'dislike' || !(vote === 'like' || item.inList || useWatched && item.watched)) continue;
    for (const genre of new Set(item.genres)) {
      if (/^[\p{L} &-]{1,40}$/u.test(genre)) signals.set(genre, (signals.get(genre) ?? 0) + 1);
    }
  }
  return [...signals].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5).map(([name]) => 'Often chooses ' + name);
}

export function renderMemory(record: AskProfileRecord): AskMemory {
  const columns: TasteFields = { likes: [], avoids: [], preferences: [] };
  for (const { field, value } of record.facts) columns[field].push(value);
  const lines = ['# Viewing preferences', '', 'Revision ' + record.revision, ''];
  const section = (title: string, values: string[]) => {
    if (values.length) lines.push('## ' + title, ...values.map(v => '- ' + v), '');
  };
  section('Enjoys', columns.likes);
  section('Avoids', columns.avoids);
  section('Preferences', columns.preferences);
  const hints = record.hints.slice();
  for (;;) {
    const result = lines.slice();
    if (hints.length) result.push('## Inferred', ...hints.map(v => '- ' + v), '');
    const markdown = result.join('\n');
    if (Buffer.byteLength(markdown) <= askLimits.memoryBytes) return { revision: record.revision, ...columns, hints, markdown };
    if (!hints.length) throw new AskError(400, 'MEMORY_TOO_LARGE', 'Shorten your preferences to fit in 8 KiB.');
    hints.pop();
  }
}
