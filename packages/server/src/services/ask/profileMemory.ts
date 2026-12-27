import { randomUUID } from 'node:crypto';
import type { AskFeedback, AskMemoryUpdate, AskPick, AskPreferences, AskStart } from '@ottlib/shared/ask';
import type { AskProfileRecord, AskProfileRepository } from '../../repositories/askProfileRepository.js';
import type { AskFeedbackRepository, AskVote } from '../../repositories/askFeedbackRepository.js';
import type { ProfilePreferenceRepository } from '../../repositories/profilePreferenceRepository.js';
import type { OwnedTitleRepository } from '../../repositories/ownedTitleRepository.js';
import { normalize } from '../catalogProjection.js';
import { describeExchange, type AskExchangeRepository, type SavedExchange, type SavedPick } from '../../repositories/askExchangeRepository.js';
import type { Group } from '../catalogGrouping.js';
import type { MemoryFiles } from './memoryFile.js';
import { inferHints, manualFacts, mergeChanges, renderMemory, type FactChange } from './learning.js';
import { AskError, notFound, stale } from './errors.js';

export interface Taste {
  revision: number;
  markdown: string;
  votes: AskVote[];
  exchanges: SavedExchange[];
  remember: boolean;
  personalize: boolean;
  fileOk: boolean;
}

export function savePick(pick: AskPick): SavedPick {
  const { kind, pickId, reason } = pick;
  return pick.kind === 'library' ? { kind: 'library', pickId, reason, key: pick.item.key }
    : { kind: 'discover', pickId, reason, suggestion: pick.suggestion };
}

export function pickIdentity(pick: AskPick) {
  if (pick.kind === 'library') return { key: pick.item.key, title: pick.item.title };
  const { mediaType, tmdbId, title } = pick.suggestion;
  return { key: 'tmdb:' + mediaType + ':' + tmdbId, title };
}

export class ProfileMemory {
  constructor(private readonly profiles: AskProfileRepository, private readonly exchanges: AskExchangeRepository,
    private readonly feedback: AskFeedbackRepository, private readonly catalogue: ProfilePreferenceRepository,
    private readonly files: MemoryFiles, private readonly watchHistory: boolean,
    private readonly owned: OwnedTitleRepository) {}

  restore(ids: number[]) {
    const stored = this.profiles.stored();
    this.files.reconcile(new Set(stored));
    for (const profile of ids) this.exchanges.prune(profile, Date.now());
    for (const profile of stored) this.files.sync(profile, this.profiles.read(profile).markdown);
  }

  deleted(profile: number) { this.files.remove(profile); }

  private save(profile: number, record: AskProfileRecord) {
    record.revision++;
    const result = renderMemory(record);
    record.markdown = result.markdown;
    record.hints = result.hints;
    this.profiles.save(profile, record);
    return result;
  }

  private mirror(profile: number, record: AskProfileRecord) {
    if (record.markdown) return this.files.sync(profile, record.markdown);
    this.files.remove(profile);
    return true;
  }

  memory(profile: number) {
    const record = this.profiles.read(profile);
    this.mirror(profile, record);
    return renderMemory(record);
  }

  edit(profile: number, edit?: AskMemoryUpdate) {
    const record = this.profiles.read(profile);
    if (edit && record.revision !== edit.revision) throw stale();
    record.facts = edit ? manualFacts(edit) : [];
    record.hints = [];
    const result = this.save(profile, record);
    this.mirror(profile, record);
    return result;
  }

  preferences(profile: number, patch?: Partial<AskPreferences>) {
    const record = this.profiles.read(profile);
    if (patch) {
      Object.assign(record.preferences, patch);
      if (!record.preferences.personalization) record.hints = [];
      this.save(profile, record);
      this.mirror(profile, record);
    }
    return record.preferences;
  }

  recent(profile: number) {
    this.exchanges.prune(profile, Date.now());
    return this.exchanges.list(profile);
  }

  history(profile: number) { return { entries: this.recent(profile).map(describeExchange) }; }

  seen(profile: number, requestId: string) { return this.exchanges.hasRequest(profile, requestId); }

  remove(profile: number, id?: string) {
    if (!this.exchanges.remove(profile, id) && id) throw notFound();
    // Durable explicit facts and votes have their own controls. We never infer from deleted conversation text.
  }

  vote(profile: number, pick: AskPick, vote: AskFeedback['vote']) {
    const { key, title } = pickIdentity(pick);
    this.feedback.put(profile, key, title, vote);
    const record = this.profiles.read(profile);
    if (record.hints.length) {
      record.hints = [];
      this.save(profile, record);
      this.mirror(profile, record);
    }
  }

  reset(profile: number) {
    this.profiles.transact(() => {
      this.exchanges.remove(profile);
      this.feedback.clear(profile);
      this.profiles.reset(profile);
    });
    this.files.remove(profile);
  }

  private visibleVotes(profile: number, groups: Group[], excludedKeys: string[] = []) {
    const votes = this.feedback.recent(profile);
    const eligible = new Set(groups.map(group => group.item.key));
    const excluded = new Set(excludedKeys);
    // An external vote predates acquisition. It must never bypass a hide or unavailable drive.
    const acquired = new Set<string>();
    if (votes.some(vote => vote.key.startsWith('tmdb:'))) {
      for (const row of this.owned.list()) {
        if (row.source === 'tmdb' && row.providerId) acquired.add('tmdb:' + (row.mediaType ?? 'movie') + ':' + row.providerId);
        else acquired.add(normalize(row.title));
      }
    }
    return votes.filter(({ key, title }) => !excluded.has(key) && (eligible.has(key) ||
      /^tmdb:(movie|tv):\d+$/.test(key) && !acquired.has(key) && !acquired.has(normalize(title))));
  }

  capture(profile: number, request: AskStart, groups: Group[]): Taste {
    if (request.private) return { revision: -1, remember: false, personalize: false,
      markdown: '', votes: [], exchanges: [], fileOk: true };
    const record = this.profiles.read(profile);
    const { memory, history, personalization } = record.preferences;
    const personalize = personalization && this.catalogue.get(profile).personalization;
    const votes = personalize ? this.visibleVotes(profile, groups, request.excludedKeys) : [];
    // Recompute inferences from current evidence. Old hints never override a new hide, vote or history setting.
    const fileOk = !memory || this.mirror(profile, record);
    record.hints = personalize ? inferHints(groups, votes, this.watchHistory) : [];
    return { revision: record.revision, remember: memory, personalize, votes,
      markdown: memory ? renderMemory(record).markdown : '', exchanges: history ? this.recent(profile) : [], fileOk };
  }

  commit(profile: number, request: AskStart, conversationId: string, taste: Taste,
    groups: Group[], picks: AskPick[], changes: FactChange[]) {
    if (request.private) return true;
    const record = this.profiles.read(profile);
    if (record.revision !== taste.revision) return false;
    const id = randomUUID();
    const createdAtMs = Date.now();
    let skipped = false;
    this.profiles.transact(() => {
      if (record.preferences.history) {
        this.exchanges.insert(profile, request.requestId, { id, conversationId, createdAtMs,
          text: request.text, picks: picks.map(savePick) });
        this.exchanges.prune(profile, createdAtMs);
      }
      if (!record.preferences.memory) return;
      record.facts = mergeChanges(record.facts, changes, request.text, id);
      record.hints = taste.personalize ? inferHints(groups, this.feedback.recent(profile), this.watchHistory) : [];
      try { this.save(profile, record); }
      catch (error) {
        if (!(error instanceof AskError) || error.code !== 'MEMORY_TOO_LARGE') throw error;
        skipped = true;
      }
    });
    return !skipped && (!record.preferences.memory || this.mirror(profile, record));
  }
}
