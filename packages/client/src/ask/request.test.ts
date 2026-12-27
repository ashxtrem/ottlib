import { describe, expect, it } from 'vitest';
import { discovery, owned, run } from './askFixtures';
import { newSearch } from './reducer';
import { makeRequest, pickReferences, recallSections, referenceDraft, reviewReference, specifySection } from './request';

describe('Ask references', () => {
  const picks = [owned(), owned(2), owned(3), discovery(), discovery(2), discovery(3)];
  const state = { ...newSearch(), picks, conversationId: run.conversationId };

  it('routes exact questions through the conversation even after a pick was previously selected', () => {
    const draft = 'What was the third movie?';
    expect(pickReferences(draft, picks)).toEqual([]);
    expect(recallSections(draft, picks)).toEqual(['library', 'discover']);
    expect(recallSections('What was the third movie yesterday?', picks)).toEqual([]);
    const clarified = specifySection(draft, 'discover');
    expect(clarified).toBe('What was the third movie in discovery?');
    expect(specifySection('Which was the 3rd title', 'library')).toBe('Which was the 3rd title in my library');
    expect(recallSections(clarified, picks)).toEqual([]);
    for (const text of [draft, clarified, 'Show me the first one again', 'Which was the 3rd title in my library?',
      'The third movie yesterday', 'More like the second movie yesterday']) {
      const input = makeRequest({ ...state, draft: text, reference: owned() }, state.scopes, new Set(), discovery());
      expect(input).toMatchObject({ text, conversationId: run.conversationId });
      expect(input).not.toHaveProperty('reference');
    }
  });

  it('sends the selected stable pick ID for similarities, including questions', () => {
    const draft = 'What else is like the third movie?';
    expect(recallSections(draft, picks)).toEqual([]);
    expect(pickReferences(draft, picks)).toEqual([owned(3), discovery(3)]);
    const input = makeRequest({ ...state, draft, reference: discovery(3) }, state.scopes, new Set());
    expect(input.reference).toEqual({ pickId: discovery(3).pickId });
  });

  it('drops a hidden seed in both manual and inferred submissions and retains edited words', () => {
    const reference = owned(3);
    reference.item.showKey = 'tv:series';
    for (const hidden of [new Set(['tv:series']), new Set(['title:3'])]) {
      const automatic = { ...state, draft: referenceDraft(reference), reference };
      expect(reviewReference(automatic, hidden)).toMatchObject({ draft: '', reference: undefined });
      const edited = { ...state, draft: 'Something lighter' };
      for (const input of [
        makeRequest({ ...edited, reference }, state.scopes, hidden),
        makeRequest(edited, state.scopes, hidden, reference),
      ]) {
        expect(input).toMatchObject({ text: edited.draft, excludedKeys: [...hidden] });
        expect(input).not.toHaveProperty('reference');
      }
    }
  });
});
