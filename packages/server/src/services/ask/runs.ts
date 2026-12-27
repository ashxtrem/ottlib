import { createHash } from 'node:crypto';
import type { AskFeedback, AskPick, AskStart } from '@ottlib/shared/ask';
import { askLimits } from '../../config/ask.js';
import { describeExchange } from '../../repositories/askExchangeRepository.js';
import { AskError, accessDenied, notFound } from './errors.js';
import type { AskViewer } from './access.js';
import type { AskLibrary } from './library.js';
import { EventBuffer } from './eventBuffer.js';
import { savePick, type ProfileMemory } from './profileMemory.js';
import { errorCode, type Recommender } from './recommend.js';

const expired = () => new AskError(410, 'EXPIRED', 'This search has expired. Start another search.');
const busy = () => new AskError(429, 'BUSY', 'A search is already running. Try again shortly.');
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('base64url');

/** Short-lived, bounded state. Requests never outlive the viewer that submitted them. */
export class AskRuns {
  private readonly runs = new Map<string, EventBuffer>();
  private readonly expired = new Map<string, { key: string; requestId: string; until: number }>();
  private readonly work = new Set<Promise<void>>();
  private interval?: NodeJS.Timeout;

  constructor(private readonly recommend: Recommender, private readonly library: AskLibrary, private readonly memory: ProfileMemory) {}

  private release(buffer: EventBuffer) {
    const id = buffer.run.runId;
    buffer.revoke();
    this.runs.delete(id);
    if (this.expired.size >= 128) this.expired.delete(this.expired.keys().next().value!);
    this.expired.set(id, { key: buffer.viewer.key, requestId: buffer.requestId, until: Date.now() + askLimits.retentionMs });
  }

  private sweep() {
    for (const [id, row] of this.expired) if (row.until <= Date.now()) this.expired.delete(id);
    for (const buffer of this.runs.values()) {
      buffer.tick();
      if (buffer.stale) this.release(buffer);
    }
    if (!this.runs.size && !this.expired.size) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  invalidate(profile?: number) {
    for (const buffer of this.runs.values()) if (profile === undefined || buffer.viewer.scope.profileId === profile) {
      this.release(buffer);
    }
  }

  revalidate() {
    for (const buffer of this.runs.values()) if (!buffer.viewer.live()) this.release(buffer);
  }

  switchDevice(device: string | null, profile: number | undefined) {
    for (const buffer of this.runs.values()) {
      const current = buffer.viewer.scope;
      if (device && current.deviceId === device && (profile === undefined || profile === current.profileId)) this.release(buffer);
    }
  }

  start(viewer: AskViewer, input: AskStart) {
    this.sweep();
    const { profileId } = viewer.scope;
    const fingerprint = digest(input);
    const all = [...this.runs.values()];
    const previous = all.find(run => run.viewer.key === viewer.key && run.requestId === input.requestId);
    if (previous) {
      if (previous.digest !== fingerprint) throw new AskError(409, 'REQUEST_CONFLICT', 'Choose a new request ID after editing.');
      return previous.run;
    }
    if ([...this.expired.values()].some(r => r.key === viewer.key && r.requestId === input.requestId) ||
        !input.private && this.memory.seen(profileId, input.requestId)) throw expired();
    const active = all.filter(run => !run.ended);
    if (active.some(run => run.viewer.scope.profileId === profileId) || active.length >= askLimits.profilesRunning) throw busy();
    if (all.length >= askLimits.maxRetainedRuns) {
      const oldest = all.find(run => run.ended);
      if (!oldest) throw busy();
      this.release(oldest);
    }
    if (!viewer.live()) throw accessDenied();
    const buffer = new EventBuffer(viewer, input.requestId, fingerprint, input.private,
      input.private ? undefined : input.conversationId,
      (pick, rules) => this.library.valid(viewer, pick, input.excludedKeys ?? [], rules));
    this.runs.set(buffer.run.runId, buffer);
    this.interval ??= setInterval(() => this.sweep(), 1000).unref();
    const task = this.recommend.run(buffer, input, id => this.recent(viewer, id))
      .catch(error => {
        if (buffer.live()) buffer.fail(errorCode(error), !(error instanceof AskError));
        else if (!buffer.ended) buffer.revoke();
      })
      .finally(() => this.work.delete(task));
    this.work.add(task);
    return buffer.run;
  }

  private find(viewer: AskViewer, id: string) {
    const buffer = this.runs.get(id);
    if (buffer?.viewer.key !== viewer.key) {
      if (this.expired.get(id)?.key === viewer.key) throw expired();
      throw notFound();
    }
    if (buffer.stale || !buffer.viewer.live()) throw expired();
    return buffer;
  }

  open(viewer: AskViewer, id: string, after: number, signal: AbortSignal) {
    return this.find(viewer, id).subscribe(after, signal);
  }

  stop(viewer: AskViewer, id: string) {
    if (this.expired.get(id)?.key === viewer.key) return;
    const buffer = this.find(viewer, id);
    buffer.stop();
    if (buffer.privateMode) this.release(buffer);
  }

  private recent(viewer: AskViewer, pickId: string) {
    for (const run of this.runs.values()) {
      if (run.privateMode || run.viewer.key !== viewer.key || run.stale || !run.viewer.live()) continue;
      const pick = run.picks.find(p => p.pickId === pickId);
      if (pick) return savePick(pick);
    }
  }

  async feedback(viewer: AskViewer, change: AskFeedback) {
    const profile = viewer.scope.profileId;
    await this.library.syncCatalog(viewer);
    const delivered = () => this.recent(viewer, change.pickId) ??
      this.memory.recent(profile).flatMap(e => e.picks).find(p => p.pickId === change.pickId);
    const saved = delivered();
    const pick = saved && await this.library.restore(viewer, saved);
    if (!viewer.live()) throw accessDenied();
    if (!pick || !delivered()) throw notFound();
    this.memory.vote(profile, pick, change.vote);
  }

  async historyDetail(viewer: AskViewer, id: string) {
    await this.library.syncCatalog(viewer);
    const exchange = this.memory.recent(viewer.scope.profileId).find(r => r.id === id);
    if (!exchange) throw notFound();
    const picks: AskPick[] = [];
    for (const saved of exchange.picks) {
      const pick = await this.library.restore(viewer, saved);
      if (pick) picks.push(pick);
    }
    if (!viewer.live()) throw accessDenied();
    if (!this.memory.recent(viewer.scope.profileId).some(r => r.id === id)) throw notFound();
    return { entry: describeExchange(exchange), picks };
  }

  async close() {
    clearInterval(this.interval);
    this.invalidate();
    this.expired.clear();
    await Promise.allSettled(this.work);
  }
}
