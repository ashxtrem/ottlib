import { askStartSchema, type AskFeedback, type AskHistoryDetail, type AskPick, type AskRun, type AskStart } from '@ottlib/shared/ask';
import { generateId } from '../utils/id';
import { ApiError } from '../hooks/apiClient';
import { getProfileToken } from '../hooks/profileSession';
import { insertDictation } from './dictation';
import { busy, fromHistory, newSearch, reduceEvent, requestFailure, type AskState } from './reducer';
import { cancelAsk, followRun, startAsk } from './stream';

interface ActiveRequest {
  controller: AbortController;
  start: Promise<AskRun>;
  runId?: string;
}

export interface ReturnAnchor {
  path: string;
  pick: AskPick;
  index: number;
  y: number;
  top: number;
}

/** One in-memory store per authenticated viewer. It outlives the Ask page, including trips to the player. */
export class AskSession {
  readonly key = generateId();
  draftGeneration = 0;
  anchor?: ReturnAnchor;
  readonly announced = new Set<string>();
  readonly votes = new Map<string, AskFeedback['vote']>();
  private state = newSearch();
  private active?: ActiveRequest;
  private listeners = new Set<() => void>();
  private disposed = false;

  constructor(readonly token: string | null, private readonly refresh: () => void) {}

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  current = () => !this.disposed && getProfileToken() === this.token;

  private replace(state: AskState) {
    this.state = state;
    for (const notify of this.listeners) notify();
  }

  update(values: Partial<Pick<AskState, 'draft' | 'scopes' | 'unwatched' | 'reference'>>) {
    if (this.current()) this.replace({ ...this.state, ...values });
  }

  /** A cleared draft can have the same text as the old one, especially when both are empty. */
  prepareDictation(text: string, start: number, end: number) {
    const generation = this.draftGeneration;
    return (transcript: string) => {
      if (!this.current() || this.draftGeneration !== generation || this.state.draft !== text) return;
      const change = insertDictation(text, start, end, transcript);
      this.update({ draft: change.value });
      return change.cursor;
    };
  }

  setPrivate(value: boolean) {
    if (!this.current() || busy(this.state) || value === this.state.private) return;
    const { draft, scopes, unwatched } = this.state;
    void this.clear();
    this.replace({ ...newSearch(), private: value, scopes, unwatched, draft: value ? draft : '' });
  }

  startOver() {
    if (!this.current() || busy(this.state)) return;
    const { private: privateMode, scopes, unwatched } = this.state;
    void this.clear();
    this.replace({ ...newSearch(), private: privateMode, scopes, unwatched });
  }

  showHistory(detail: AskHistoryDetail) {
    if (busy(this.state) || this.state.private || !this.current()) return;
    this.announced.clear();
    this.anchor = undefined;
    this.draftGeneration++;
    this.replace(fromHistory(detail));
  }

  async submit(request: AskStart) {
    if (!this.current() || this.active || request.private !== this.state.private) return;
    const checked = askStartSchema.safeParse(request);
    if (!checked.success) {
      this.replace({ ...this.state, message: 'Check the length, sources and number of hidden titles, then try again.' });
      return;
    }
    const input = checked.data;
    const previous = this.state;
    this.draftGeneration++;
    if (previous.private && previous.runId) void cancelAsk(previous.runId, this.token).catch(() => {});
    this.announced.clear();
    this.anchor = undefined;
    const controller = new AbortController();
    const active: ActiveRequest = { controller, start: startAsk(input, this.token, controller.signal) };
    this.active = active;
    const relevant = () => this.current() && this.active === active;
    // Keep the submitted seed in memory so a retry can check hides even after the result rows change.
    const requestPick = input.reference && [previous.reference, previous.requestPick, ...previous.picks]
      .find(pick => pick?.pickId === input.reference?.pickId);
    this.replace({ ...newSearch(), phase: 'starting', request: input, requestPick, question: input.text, scopes: input.scopes,
      private: input.private, unwatched: input.unwatched, conversationId: input.conversationId });
    try {
      const run = await active.start;
      if (!relevant()) return; // Stop takes responsibility for cancelling a late acknowledgement.
      active.runId = run.runId;
      this.replace({ ...this.state, phase: 'running', runId: run.runId, conversationId: input.private ? undefined : run.conversationId });
      await followRun(run.runId, this.token, active.controller.signal,
        event => { if (relevant()) this.replace(reduceEvent(this.state, event)); },
        () => { if (relevant()) this.replace({ ...this.state, phase: 'reconnecting' }); });
      if (relevant() && !input.private) this.refresh();
    } catch (error) {
      if (!relevant()) return;
      if (error instanceof ApiError && ([401, 403].includes(error.status) || error.code === 'PROFILE_REQUIRED')) {
        this.active = undefined;
        this.forget();
        this.refresh();
      } else {
        if (active.runId) void cancelAsk(active.runId, this.token).catch(() => {});
        this.replace({ ...this.state, phase: this.state.picks.length ? 'partial' : 'failed', ...requestFailure(error) });
      }
    } finally {
      if (this.active === active) this.active = undefined;
    }
  }

  async stop() {
    const active = this.active;
    if (!active) return;
    this.active = undefined;
    active.controller.abort();
    const stopped = this.state.request;
    this.replace({ ...this.state, phase: 'cancelled', runId: undefined });
    try {
      // Leave the small POST alive just long enough to learn which run must be stopped.
      const id = active.runId ?? (await active.start).runId;
      await cancelAsk(id, this.token);
    } catch {
      if (this.current() && this.state.phase === 'cancelled' && this.state.request === stopped) {
        this.replace({ ...this.state, message: 'Disconnected. Could not confirm that the server stopped.' });
      }
    }
  }

  private forget() {
    this.announced.clear();
    this.votes.clear();
    this.anchor = undefined;
    this.draftGeneration++;
    this.replace(newSearch());
  }

  clear = async () => {
    const { private: isPrivate, runId } = this.state;
    const shutdown = this.active ? this.stop() : isPrivate && runId ? cancelAsk(runId, this.token).catch(() => {}) : undefined;
    this.forget();
    await shutdown;
  };

  mount() {
    this.disposed = false;
    return () => {
      this.disposed = true;
      void this.clear();
    };
  }
}
