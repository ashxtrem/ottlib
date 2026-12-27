import { ASK_TEXT_LIMIT, type AskPick, type AskScope, type AskStart } from '@ottlib/shared/ask';
import { generateId } from '../utils/id';
import { pickTitle, visiblePick, type AskState } from './reducer';

const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth'];
const pickOrdinal = new RegExp(
  '\\b(?:' + ordinals.join('|') + ')\\b(?=\\s+(?:one|pick|option|movie|film|show|recommendation|title|suggestion|result)\\b|[?.!,]|$)' +
  '|\\b\\d+(?:st|nd|rd|th)\\b|(?:\\bnumber\\s*|#)\\d+\\b', 'gu');
const historical = /\b(yesterday|last week|last night|last time|previously|earlier|ago)\b/i;

/** An ordinal refers to the visible order in one section. Explicit historical references are resolved by OttLib. */
function ordinalPicks(text: string, picks: AskPick[]) {
  if (historical.test(text)) return [];
  const words = text.toLowerCase().match(pickOrdinal) ?? [];
  for (const phrase of words) {
    const index = phrase.match(/\d+/)?.[0];
    const ordinal = index ? Number(index) - 1 : ordinals.indexOf(phrase);
    if (ordinal < 0 || ordinal >= 15) continue;
    const scopes: AskScope[] = /\b(discover|discovery|outside|external|other row|not in (?:my |the )?library)\b/i.test(text) ? ['discover'] :
      /\b(library|owned|watch now)\b/i.test(text) ? ['library'] : ['library', 'discover'];
    return scopes.flatMap(scope => picks.filter(p => p.kind === scope)[ordinal] ?? []);
  }
  return [];
}

function needsConversationLookup(text: string) {
  const exact = /\b(?:what|which|remind|recall|again|suggested|recommended|previous)\b/i.test(text) &&
    !/\b(?:like|similar|instead|funnier|shorter|longer)\b/i.test(text);
  return (historical.test(text) || exact) && !!text.toLowerCase().match(pickOrdinal);
}

/** A pick ID requests similar titles. Exact questions need the server's ordered conversation instead. */
export function pickReferences(text: string, picks: AskPick[]) {
  return needsConversationLookup(text) ? [] : ordinalPicks(text, picks);
}

export function recallSections(text: string, picks: AskPick[]) {
  const matches = needsConversationLookup(text) ? ordinalPicks(text, picks) : [];
  return matches.length > 1 ? matches.map(pick => pick.kind) : [];
}

export function specifySection(text: string, scope: AskScope) {
  const suffix = scope === 'library' ? ' in my library' : ' in discovery';
  return text.replace(/([?.!]*\s*)$/u, suffix + '$1');
}

export const referenceDraft = (pick: AskPick) => 'More like ' + pickTitle(pick);

export function reviewReference(state: AskState, hidden: ReadonlySet<string>): AskState {
  const { reference, draft } = state;
  if (!reference) return state;
  if (!visiblePick(reference, hidden)) {
    return { ...state, reference: undefined, draft: draft === referenceDraft(reference) ? '' : draft };
  }
  return needsConversationLookup(draft) ? { ...state, reference: undefined } : state;
}

export function retryReferenceAvailable(state: AskState, hidden: ReadonlySet<string>) {
  if (!state.request?.reference) return true;
  return state.requestPick?.pickId === state.request.reference.pickId && visiblePick(state.requestPick, hidden);
}

export function validateDraft(draft: string, scopes: AskScope[], hidden: ReadonlySet<string>) {
  if (draft.length > ASK_TEXT_LIMIT) return 'Shorten your request by ' + (draft.length - ASK_TEXT_LIMIT) + ' characters.';
  if (!scopes.length) return 'Select at least one source.';
  if (hidden.size > 2000 || [...hidden].some(key => key.length > 200 || !key.length)) {
    return 'Some hidden titles cannot be included. Review Hidden titles before searching.';
  }
}

export function makeRequest(state: AskState, scopes: AskScope[], hidden: ReadonlySet<string>, reference?: AskPick): AskStart {
  const { draft, reference: selected } = reviewReference({ ...state, reference: state.reference ?? reference }, hidden);
  return {
    requestId: generateId(), text: draft.trim(), scopes, unwatched: state.unwatched, private: state.private,
    ...(state.conversationId && !state.private && { conversationId: state.conversationId }),
    ...(selected && !state.private && { reference: { pickId: selected.pickId } }),
    excludedKeys: [...hidden],
  };
}
