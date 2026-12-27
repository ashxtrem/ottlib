import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskRun } from '@ottlib/shared/ask';
import { ApiError } from '../hooks/apiClient';
import { getProfileToken } from '../hooks/profileSession';
import { cancelAsk, followRun, startAsk } from './stream';
import { discovery, envelope, finished, id, owned, request, run } from './askFixtures';
import { AskSession } from './session';
import { retryReferenceAvailable } from './request';
import { closeAskBeforeSwitch, onAskViewerChange } from './viewerChange';

vi.mock('../hooks/profileSession', () => ({ getProfileToken: vi.fn() }));
vi.mock('./stream', async original => ({ ...await original<typeof import('./stream')>(),
  cancelAsk: vi.fn(), startAsk: vi.fn(), followRun: vi.fn(),
}));

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => { resolve = complete; });
  return { promise, resolve };
}

const refresh = vi.fn();
const token = 'captured-token';
const first = { ...envelope(1), ...owned() };
const anchor = { path: '/movie/1', pick: owned(), index: 0, y: 15, top: 30 };
let session: AskSession;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getProfileToken).mockReturnValue(token);
  vi.mocked(startAsk).mockResolvedValue(run);
  vi.mocked(cancelAsk).mockResolvedValue();
  session = new AskSession(token, refresh);
});

describe('Ask session ownership', () => {
  it('immediately enters starting, prevents double submission, streams while visiting details and remembers the anchor', async () => {
    const gate = pending<void>();
    const completion = pending<void>();
    vi.mocked(followRun).mockImplementation(async (_, captured, _signal, emit, disconnected) => {
      expect(captured).toBe(token);
      emit(first);
      disconnected();
      gate.resolve();
      await completion.promise;
      emit({ ...envelope(2), ...discovery() });
      emit(finished(3));
    });
    const result = session.submit(request);
    expect(session.getSnapshot().phase).toBe('starting');
    await session.submit({ ...request, requestId: id(100) });
    expect(startAsk).toHaveBeenCalledOnce();
    await gate.promise;
    expect(session.getSnapshot()).toMatchObject({ phase: 'reconnecting', picks: [first], conversationId: run.conversationId });
    session.anchor = anchor;
    completion.resolve();
    await result;
    expect(session.anchor).toBe(anchor);
    expect(session.getSnapshot().phase).toBe('complete');
    expect(session.getSnapshot().picks).toHaveLength(2);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('cancels a late acknowledgement using the captured token even after the profile has changed', async () => {
    const waiting = pending<AskRun>();
    vi.mocked(startAsk).mockReturnValueOnce(waiting.promise);
    const result = session.submit(request);
    const stop = session.stop();
    vi.mocked(getProfileToken).mockReturnValue('other-profile');
    waiting.resolve(run);
    await Promise.all([result, stop]);
    expect(cancelAsk).toHaveBeenCalledExactlyOnceWith(run.runId, token);
    expect(followRun).not.toHaveBeenCalled();
    expect(session.getSnapshot().phase).toBe('cancelled');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('stops the stream, leaves useful cards and ignores later completion or reconnect callbacks', async () => {
    const gate = pending<void>();
    const completion = pending<void>();
    vi.mocked(followRun).mockImplementation(async (_, _captured, signal, emit, disconnected) => {
      emit(first);
      gate.resolve();
      await completion.promise;
      expect(signal.aborted).toBe(true);
      disconnected();
      emit(finished(2));
    });
    const result = session.submit(request);
    await gate.promise;
    await session.stop();
    completion.resolve();
    await result;
    expect(session.getSnapshot()).toMatchObject({ phase: 'cancelled', picks: [first] });
    expect(cancelAsk).toHaveBeenCalledExactlyOnceWith(run.runId, token);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('clears the old viewer before token replacement, including draft, picks, votes, anchors and pending notifications', async () => {
    const gate = pending<void>();
    const completion = pending<void>();
    vi.mocked(followRun).mockImplementation(async (_, _captured, _signal, emit) => {
      emit(first);
      gate.resolve();
      await completion.promise;
      emit({ ...envelope(2), ...discovery() });
      emit(finished(3));
    });
    const unsubscribe = onAskViewerChange(session.clear);
    const result = session.submit(request);
    await gate.promise;
    session.anchor = anchor;
    session.update({ draft: 'private words' });
    session.announced.add('MODEL_FALLBACK');
    session.votes.set(first.pickId, 'like');
    await closeAskBeforeSwitch();
    unsubscribe();
    expect(cancelAsk).toHaveBeenCalledExactlyOnceWith(run.runId, token);
    vi.mocked(getProfileToken).mockReturnValue('new-token');
    completion.resolve();
    await result;
    session.update({ draft: 'late speech' });
    await session.submit(request);
    expect(startAsk).toHaveBeenCalledOnce();
    expect(session.getSnapshot()).toMatchObject({ phase: 'idle', draft: '', picks: [], notices: [] });
    expect(session.getSnapshot().question).toBeUndefined();
    expect(session.anchor).toBeUndefined();
    expect(session.votes.size + session.announced.size).toBe(0);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('leaves a private turn out of history, refuses to open a saved turn and releases private replay data on exit', async () => {
    vi.mocked(followRun).mockImplementation(async (_, _captured, _signal, emit) => { emit(first); emit(finished(2)); });
    session.update({ draft: 'typed first' });
    session.setPrivate(true);
    expect(session.getSnapshot()).toMatchObject({ draft: 'typed first', private: true });
    await session.submit({ ...request, private: true });
    expect(session.getSnapshot().conversationId).toBeUndefined();
    session.showHistory({ entry: { id: id(201), createdAtMs: 10, text: 'old', libraryCount: 0, discoverCount: 0,
      conversationId: id(202) }, picks: [] });
    expect(session.getSnapshot().question).toBe(request.text);
    expect(refresh).not.toHaveBeenCalled();
    session.update({ draft: 'private follow-up' });
    session.setPrivate(false);
    expect(cancelAsk).toHaveBeenCalledExactlyOnceWith(run.runId, token);
    expect(session.getSnapshot()).toMatchObject({ draft: '', picks: [], private: false });
    expect(session.getSnapshot().question).toBeUndefined();
    expect(session.getSnapshot().request).toBeUndefined();
  });

  it('discards private text, dictation and late speech even if the next draft is identical', async () => {
    session.setPrivate(true);
    const late = session.prepareDictation('', 0, 0);
    const insert = session.prepareDictation('', 0, 0);
    expect(insert('Private transcript')).toBe(18);
    expect(session.getSnapshot().draft).toBe('Private transcript');
    session.update({ draft: 'Private words', reference: owned() });
    const generation = session.draftGeneration;
    session.setPrivate(false);
    expect(session.draftGeneration).toBeGreaterThan(generation);
    expect(late('Late private transcript')).toBeUndefined();
    await session.submit({ ...request, private: true, text: 'Stale private search' });
    expect(startAsk).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ private: false, draft: '', picks: [] });
    expect(session.getSnapshot().reference).toBeUndefined();
  });

  it('ignores late private events and reconnects after Stop and a return to normal searches', async () => {
    const waiting = pending<void>();
    const resume = pending<void>();
    vi.mocked(followRun).mockImplementationOnce(async (_, _captured, _signal, emit, disconnected) => {
      waiting.resolve();
      await resume.promise;
      disconnected();
      emit(first);
      emit(finished(2));
    });
    session.setPrivate(true);
    const sent = session.submit({ ...request, private: true, text: 'Private search' });
    await waiting.promise;
    await session.stop();
    session.setPrivate(false);
    session.update({ draft: 'New normal draft' });
    resume.resolve();
    await sent;
    expect(session.getSnapshot()).toMatchObject({ private: false, draft: 'New normal draft', phase: 'idle', picks: [] });
    expect(session.getSnapshot().question).toBeUndefined();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('drops any delivered content on revoked access and refreshes capabilities', async () => {
    vi.mocked(followRun).mockImplementation(async (_, _captured, _signal, emit) => {
      emit(first);
      throw new ApiError('Access revoked', 403, 'ASK_DENIED');
    });
    await session.submit(request);
    expect(session.getSnapshot()).toMatchObject({ phase: 'idle', draft: '', picks: [] });
    expect(session.getSnapshot().question).toBeUndefined();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('checks a referenced pick again before retry even after the previous result cards were replaced', async () => {
    vi.mocked(followRun).mockImplementationOnce(async (_, _captured, _signal, emit) => {
      emit(first);
      emit(finished(2));
    });
    await session.submit(request);
    vi.mocked(startAsk).mockRejectedValue(new Error('Connection lost'));
    const follow = { ...request, text: 'More like the first one', reference: { pickId: first.pickId } };
    await session.submit({ ...follow, requestId: id(100) });
    expect(session.getSnapshot()).toMatchObject({ phase: 'failed', retryable: true, picks: [] });
    expect(retryReferenceAvailable(session.getSnapshot(), new Set())).toBe(true);
    await session.submit({ ...follow, requestId: id(101) });
    expect(retryReferenceAvailable(session.getSnapshot(), new Set(['m:1']))).toBe(false);
    expect(retryReferenceAvailable(session.getSnapshot(), new Set(['m:2']))).toBe(true);
  });

  it('keeps Private enabled after Start over and wipes any pending dictation undo state', () => {
    session.setPrivate(true);
    session.update({ draft: 'private words', scopes: ['library'], unwatched: true });
    const generation = session.draftGeneration;
    session.startOver();
    expect(session.draftGeneration).toBeGreaterThan(generation);
    expect(session.getSnapshot()).toMatchObject({ private: true, draft: '', scopes: ['library'], unwatched: true });
  });

  it('rejects bad submissions before dispatch and ignores callbacks after unmount', async () => {
    const dispose = session.mount();
    await session.submit({ ...request, text: '   ' });
    expect(session.getSnapshot().message).toContain('Check');
    dispose();
    await session.submit(request);
    expect(startAsk).not.toHaveBeenCalled();
    expect(session.current()).toBe(false);
  });
});
