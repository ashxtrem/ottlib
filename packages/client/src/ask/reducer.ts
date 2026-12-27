import type { AskEvent, AskHistoryDetail, AskPick, AskScope, AskStart } from '@ottlib/shared/ask';
import { hideKeyOf } from '@ottlib/shared';
import { ApiError } from '../hooks/apiClient';
import { AskProtocolError } from './stream';

type Progress = Extract<AskEvent, { kind: 'progress' }>['stage'];
type Notice = Extract<AskEvent, { kind: 'notice' }>;
type Outcome = Extract<AskEvent, { kind: 'finished' }>['outcome'];

export interface AskState {
  phase: 'idle' | 'starting' | 'running' | 'reconnecting' | 'history' | Outcome;
  stage: Progress;
  picks: AskPick[];
  notices: Notice[];
  draft: string;
  scopes: AskScope[];
  unwatched: boolean;
  private: boolean;
  request?: AskStart;
  requestPick?: AskPick;
  question?: string;
  conversationId?: string;
  runId?: string;
  reference?: AskPick;
  message?: string;
  retryable?: boolean;
}

export const newSearch = (): AskState => ({
  phase: 'idle', stage: 'preparing', picks: [], notices: [], draft: '', unwatched: false,
  scopes: ['library', 'discover'], private: false,
});

export const busy = ({ phase }: AskState) => phase === 'starting' || phase === 'running' || phase === 'reconnecting';
export const pickTitle = (pick: AskPick) => pick.kind === 'library' ? pick.item.title : pick.suggestion.title;

export function visiblePick(pick: AskPick, hidden: ReadonlySet<string>) {
  return pick.kind === 'discover' || (pick.item.movieId != null && !hidden.has(pick.item.key) &&
    !hidden.has(hideKeyOf({ id: pick.item.movieId, showKey: pick.item.showKey })));
}

export function visiblePicks(picks: AskPick[], hidden: ReadonlySet<string>) {
  return picks.filter(pick => visiblePick(pick, hidden));
}

export function summarizePicks(picks: AskPick[]) {
  const owned = picks.filter(p => p.kind === 'library').length;
  const extra = picks.length - owned;
  return [owned && owned + ' in your library', extra && extra + ' to explore'].filter(Boolean).join(' · ') || 'No matches this time';
}

export function fromHistory(detail: AskHistoryDetail): AskState {
  return { ...newSearch(), phase: 'history', picks: detail.picks,
    question: detail.entry.text, conversationId: detail.entry.conversationId };
}

export function messageFor(code?: string) {
  switch (code) {
    case 'BUSY': return 'Another search is running. Try again in a moment.';
    case 'NEEDS_LOGIN': return 'Sign in to the CLI on the server and refresh its status.';
    case 'LIMITED': return 'The plan limit has been reached. Try again after it resets.';
    case 'USAGE_UNVERIFIED': return 'Included plan usage could not be verified.';
    case 'SAFETY_BLOCKED': return 'The CLI could not run with the required safeguards.';
    case 'UNAVAILABLE': return 'The selected provider is unavailable. Refresh its status in Settings.';
    case 'MODEL_UNAVAILABLE': return 'The saved model or effort is unavailable. Review the choices in Settings.';
    case 'NOT_INSTALLED': return 'The selected CLI is missing from the server.';
    case 'UNSUPPORTED_VERSION': return 'The installed CLI version is unsupported.';
    case 'LOCAL_ONLY': return 'Using local library matches. The AI provider is unavailable.';
    case 'DISCOVERY_UNAVAILABLE': return 'Discovery is unavailable. Try searching your library.';
    case 'LOCAL_FORMAT_REQUIRED': return 'Audio and video formats can only be checked for titles in your library.';
    case 'MEMORY_SAVE_FAILED': return 'Your picks are ready, but your profile memory could not be updated.';
    case 'FEWER_MATCHES': return 'Only a few titles fit this request.';
    case 'NO_MATCHES': return 'No titles match all your filters. Try changing one.';
    case 'TIMEOUT': return 'The search timed out. Try a shorter request.';
    case 'REFERENCE_REQUIRED': return 'Which pick did you mean? Choose a card or name the library or discovery row.';
    case 'REFERENCE_UNAVAILABLE': return 'Couldn’t find the earlier pick. Choose a different one or describe it.';
    case 'PROTOCOL_ERROR': return 'The provider sent an unreadable response. Try again.';
    case 'PROVIDER_FAILED': return 'The provider could not finish this search. Try again later.';
    case 'EFFORT_FALLBACK': return 'The saved effort is unavailable. Using the default effort for this model.';
    case 'MODEL_FALLBACK': return 'The saved model is unavailable. Using the provider default.';
    default: return 'Could not finish this search. Check the server and try again.';
  }
}

export function noticeText(notice: Notice) {
  if (notice.code === 'EFFORT_FALLBACK' && notice.effectiveModel) {
    return 'Saved effort ' + (notice.requestedModel ?? '') + ' is unavailable. Using ' + notice.effectiveModel + ' effort.';
  }
  if (notice.code === 'MODEL_FALLBACK' && notice.effectiveModel) {
    return (notice.requestedModel || 'Your saved model') + ' is unavailable. Using ' + notice.effectiveModel + '.';
  }
  return messageFor(notice.code);
}

export function requestFailure(error: unknown): Partial<AskState> {
  if (error instanceof ApiError) {
    if (error.code === 'REFERENCE_REQUIRED' || error.code === 'REFERENCE_UNAVAILABLE') return { message: messageFor(error.code), retryable: false };
    if (error.status === 410) return { message: 'This search expired. You can still open the picks below.', retryable: true };
    if (error.status === 429) return { message: messageFor(error.code ?? 'BUSY'), retryable: true };
    if (error.status === 409) return { message: 'This request is out of date. Start a new conversation.', retryable: false };
    if (error.status === 400) return { message: 'Review the request and your selected filters.', retryable: false };
    if (error.status === 404) return { message: 'Search unavailable. Look in History for saved results.', retryable: true };
    return { message: messageFor(error.code), retryable: error.status >= 500 };
  }
  return { message: error instanceof AskProtocolError ? error.message : 'The connection was interrupted. Check the server and try again.', retryable: true };
}

export function reduceEvent(state: AskState, event: AskEvent): AskState {
  if (!busy(state) || state.runId !== event.runId) return state;
  switch (event.kind) {
    case 'progress': return { ...state, phase: 'running', stage: event.stage };
    case 'library':
    case 'discover': {
      const duplicate = state.picks.some(p => p.pickId === event.pickId ||
        (p.kind === 'library' && event.kind === 'library' && p.item.key === event.item.key) ||
        (p.kind === 'discover' && event.kind === 'discover' && p.suggestion.tmdbId === event.suggestion.tmdbId &&
          p.suggestion.mediaType === event.suggestion.mediaType));
      return { ...state, phase: 'running', picks: duplicate ? state.picks : [...state.picks, event] };
    }
    case 'notice':
      return state.notices.some(n => n.code === event.code) ? state
        : { ...state, phase: 'running', notices: [...state.notices, event] };
    case 'finished':
      return { ...state, phase: event.outcome, retryable: event.retryable,
        message: ['partial', 'failed'].includes(event.outcome) ? messageFor(event.code) : undefined };
  }
}
