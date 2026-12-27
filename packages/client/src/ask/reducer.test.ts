import { describe, expect, it } from 'vitest';
import { ASK_TEXT_LIMIT, askStartSchema, type AskEvent } from '@ottlib/shared/ask';
import { ApiError } from '../hooks/apiClient';
import { discovery, envelope, finished, id, owned, run } from './askFixtures';
import { insertDictation } from './dictation';
import { busy, fromHistory, newSearch, noticeText, reduceEvent, requestFailure, summarizePicks, visiblePicks } from './reducer';
import { makeRequest, pickReferences, validateDraft } from './request';

describe('Ask state', () => {
  const active = { ...newSearch(), runId: run.runId, phase: 'running' as const };
  const pick = { ...envelope(1), ...owned() };
  const notice: AskEvent = { ...envelope(2), kind: 'notice', code: 'MODEL_FALLBACK', requestedModel: 'old', effectiveModel: 'new' };

  it('keeps the spinner during early results and replay, discards stale and duplicate cards, then seals the list', () => {
    expect(reduceEvent(active, { ...pick, runId: id(41) })).toBe(active);
    const one = reduceEvent(active, pick);
    expect(busy(one)).toBe(true);
    expect(one.picks).toEqual([pick]);
    const resumed = reduceEvent({ ...one, phase: 'reconnecting' }, { ...pick, pickId: id(42) });
    expect(resumed.picks).toBe(one.picks);
    const extra = reduceEvent(resumed, { ...envelope(2), ...discovery() });
    expect(reduceEvent(extra, { ...envelope(3), ...discovery(), pickId: id(45) }).picks).toHaveLength(2);
    const complete = reduceEvent(extra, finished(4));
    expect(complete.phase).toBe('complete');
    expect(busy(complete)).toBe(false);
    expect(reduceEvent(complete, { ...envelope(5), ...owned(3) })).toBe(complete);
    expect(summarizePicks(complete.picks)).toBe('1 in your library · 1 to explore');
  });

  it('retains early picks after partial failure and reports safe, actionable notices once', () => {
    const state = reduceEvent(reduceEvent(active, pick), notice);
    expect(reduceEvent(state, notice)).toBe(state);
    expect(noticeText(notice)).toContain('Using new');
    expect(noticeText({ ...notice, code: 'EFFORT_FALLBACK', effectiveModel: 'low' })).toContain('low effort');
    expect(noticeText({ ...notice, code: 'LOCAL_ONLY' })).toContain('local library');
    expect(noticeText({ ...notice, code: 'UNKNOWN' })).not.toContain('UNKNOWN');
    const partial = reduceEvent(state, { ...envelope(3), kind: 'finished', outcome: 'partial', retryable: true,
      code: 'TIMEOUT', libraryCount: 1, discoverCount: 0 });
    expect(partial).toMatchObject({ phase: 'partial', picks: [pick], retryable: true });
    expect(partial.message).toContain('timed out');
    expect(requestFailure(new ApiError('raw text', 409, 'REFERENCE_REQUIRED')).message).toContain('Which pick');
    expect(requestFailure(new ApiError('raw text', 404, 'REFERENCE_UNAVAILABLE')).message).toContain('earlier pick');
    expect(requestFailure(new ApiError('raw text', 429, 'BUSY')).message).not.toContain('raw text');
  });

  it('rechecks device hides on live and historical rows, including whole shows and catalogue keys', () => {
    const show = owned(3);
    show.item.showKey = 'tv:series';
    const picks = [owned(1), owned(2), show, discovery()];
    const current = fromHistory({ entry: { id: id(64), conversationId: run.conversationId, text: 'Previous search',
      libraryCount: 3, discoverCount: 1, createdAtMs: 123 }, picks });
    expect(current).toMatchObject({ phase: 'history', conversationId: run.conversationId, question: 'Previous search' });
    const visible = visiblePicks(current.picks, new Set(['m:1', 'title:2', 'tv:series']));
    expect(visible).toEqual([discovery()]);
    expect(summarizePicks(visible)).toBe('1 to explore');
    expect(summarizePicks([])).toBe('No matches this time');
  });
});

describe('voice review and follow-ups', () => {
  it('inserts at the caret, replaces only selected words, or replaces all while preserving punctuation', () => {
    expect(insertDictation('The red car.', 4, 7, 'blue')).toEqual({ value: 'The blue car.', cursor: 8 });
    expect(insertDictation('A film!', 6, 6, 'for two')).toEqual({ value: 'A film for two!', cursor: 14 });
    expect(insertDictation('A film!', 0, 7, 'New words')).toEqual({ value: 'New words', cursor: 9 });
    expect(insertDictation('Try', 3, 3, 'संगीत')).toMatchObject({ value: 'Try संगीत' });
  });

  it('retains an overlong dictation for review and blocks requests without usable scopes or safe exclusions', () => {
    const spoken = 'a'.repeat(ASK_TEXT_LIMIT + 1);
    const draft = insertDictation('', 0, 0, spoken).value;
    expect(draft).toBe(spoken);
    expect(validateDraft(draft, ['library'], new Set())).toContain('Shorten');
    expect(validateDraft(draft.slice(1), ['library'], new Set())).toBeUndefined();
    expect(validateDraft('text', [], new Set())).toContain('source');
    expect(validateDraft('text', ['library'], new Set(['x'.repeat(201)]))).toContain('hidden');
  });

  it('disambiguates ordinals by visible section and leaves earlier conversations to the server', () => {
    const picks = [discovery(), owned(), owned(7), discovery(2)];
    expect(pickReferences('More like the second one', picks)).toEqual([owned(7), discovery(2)]);
    expect(pickReferences('Like the 2nd result in my library', picks)).toEqual([owned(7)]);
    expect(pickReferences('The second option outside my library', picks)).toEqual([discovery(2)]);
    expect(pickReferences('Discover more like #2', picks)).toEqual([discovery(2)]);
    expect(pickReferences('What was the first title yesterday?', picks)).toEqual([]);
    expect(pickReferences('A second chance romance', picks)).toEqual([]);
    expect(pickReferences('A short film under 2 hours', picks)).toEqual([]);
  });

  it('sends only confirmed text, an opaque reference, exclusions and profile-safe context', () => {
    const state = { ...newSearch(), reference: discovery(), conversationId: run.conversationId, draft: '  A lighter one  ' };
    const exclusions = new Set(['m:123']);
    const normal = askStartSchema.parse(makeRequest(state, state.scopes, exclusions));
    expect(normal).toMatchObject({ text: 'A lighter one', reference: { pickId: discovery().pickId },
      conversationId: run.conversationId, excludedKeys: ['m:123'] });
    const ephemeral = askStartSchema.parse(makeRequest({ ...state, private: true }, ['discover'], exclusions));
    expect(ephemeral).toMatchObject({ private: true, scopes: ['discover'] });
    expect(ephemeral).not.toHaveProperty('conversationId');
    expect(ephemeral).not.toHaveProperty('reference');
    expect(ephemeral.requestId).not.toBe(normal.requestId);
  });
});
