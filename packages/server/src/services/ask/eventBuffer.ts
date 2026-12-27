import { randomUUID } from 'node:crypto';
import { askEventSchema, type AskEvent, type AskPick, type AskRun } from '@ottlib/shared/ask';
import { askLimits } from '../../config/ask.js';
import type { AskViewer } from './access.js';
import type { Criteria } from './criteria.js';
import { AskError } from './errors.js';

type Strip<T> = T extends unknown ? Omit<T, 'seq' | 'v' | 'runId'> : never;
type Payload = Strip<AskEvent>;
type Finished = Extract<Payload, { kind: 'finished' }>;
type Stage = Extract<Payload, { kind: 'progress' }>['stage'];
type Verify = (pick: AskPick, rules: Criteria[]) => Promise<boolean>;
const invalid = () => new AskError(410, 'EXPIRED', 'This search is no longer available.');

/** A single event log is both the live fan-out and the cursor for reconnects. */
export class EventBuffer {
  private readonly events: AskEvent[] = [];
  private readonly wake = new Set<() => void>();
  private readonly controller = new AbortController();
  private readonly notices = new Set<string>();
  private bytes = 0;
  private stage?: Stage;
  private readers = 0;
  private detachedAt = Date.now();
  private finishedAt = 0;
  private revoked = false;
  readonly signal = this.controller.signal;
  readonly picks: AskPick[] = [];
  readonly rules: Criteria[] = [];
  readonly startedAt = Date.now();
  readonly run: AskRun;

  constructor(readonly viewer: AskViewer, readonly requestId: string, readonly digest: string,
    readonly privateMode: boolean, conversationId: string | undefined, private readonly verify: Verify) {
    this.run = { runId: randomUUID(), conversationId: conversationId ?? randomUUID(),
      expiresAtMs: this.startedAt + askLimits.runMs + askLimits.retentionMs };
    this.progress('preparing');
  }

  get ended() { return this.finishedAt > 0; }
  get count() { return this.picks.length; }
  get libraryCount() { return this.picks.filter(p => p.kind === 'library').length; }
  get discoverCount() { return this.count - this.libraryCount; }
  get stale() { return this.revoked || this.ended && Date.now() - this.finishedAt >= askLimits.retentionMs; }

  live() { return !this.revoked && !this.ended && this.viewer.live(); }

  tick() {
    if (this.revoked || this.ended && !this.readers) return;
    if (!this.viewer.live()) this.revoke();
    else if (!this.ended) {
      if (!this.readers && Date.now() - this.detachedAt >= askLimits.reconnectMs) this.stop();
      else if (Date.now() - this.startedAt >= askLimits.runMs) this.fail('TIMEOUT');
    }
  }

  private notify() { for (const resume of [...this.wake]) resume(); }

  private append(payload: Payload): boolean {
    if (!this.live()) return false;
    const event = askEventSchema.parse({ v: 1, runId: this.run.runId, seq: this.events.length + 1, ...payload });
    const length = Buffer.byteLength(JSON.stringify(event)) + 1;
    if (payload.kind !== 'finished' && (length > askLimits.eventBytes ||
      this.events.length >= askLimits.replayEvents - 1 || this.bytes + length > askLimits.replayBytes - 512)) {
      this.fail('RESPONSE_TOO_LARGE');
      return false;
    }
    this.bytes += length;
    this.events.push(event);
    this.notify();
    return true;
  }

  progress(stage: Stage) {
    if (this.stage !== stage && this.append({ kind: 'progress', stage })) this.stage = stage;
  }

  notice(code: string, model?: { requestedModel: string; effectiveModel: string }) {
    if (!this.notices.has(code) && this.append({ kind: 'notice', code, ...model })) this.notices.add(code);
  }

  add(pick: AskPick) {
    if (!this.append(pick)) return false;
    this.picks.push(pick);
    return true;
  }

  finish(outcome: Finished['outcome'], code?: string, retryable = false) {
    if (this.ended || this.revoked) return;
    if (!this.append({ kind: 'finished', outcome, code, libraryCount: this.libraryCount,
      discoverCount: this.discoverCount, retryable })) return this.revoke();
    this.finishedAt = Date.now();
    this.controller.abort();
  }

  fail(code: string, retryable = true) { this.finish(this.count ? 'partial' : 'failed', code, retryable); }
  stop() { this.finish('cancelled'); }

  revoke() {
    this.revoked = true;
    this.controller.abort();
    this.picks.length = 0;
    this.events.length = 0;
    this.notify();
  }

  private wait(signal: AbortSignal) {
    return new Promise<boolean>(resolve => {
      const end = (heartbeat: boolean) => {
        clearTimeout(timer);
        this.wake.delete(next);
        signal.removeEventListener('abort', next);
        resolve(heartbeat);
      };
      const next = () => end(false);
      const timer = setTimeout(() => end(true), askLimits.heartbeatMs);
      this.wake.add(next);
      signal.addEventListener('abort', next, { once: true });
    });
  }

  subscribe(after: number, signal: AbortSignal) {
    if (this.stale || !this.viewer.live()) throw invalid();
    if (after > this.events.length) throw new AskError(409, 'INVALID_CURSOR', 'This search has not reached that event.');
    if (this.readers >= 4) throw new AskError(429, 'BUSY', 'Too many open readers.');
    return this.read(after, signal);
  }

  private async *read(cursor: number, signal: AbortSignal) {
    this.readers++;
    try {
      while (!signal.aborted && !this.revoked && this.viewer.live()) {
        const event = this.events[cursor];
        if (!event) {
          if (this.ended) return;
          if (await this.wait(signal) && !signal.aborted && !this.revoked && this.viewer.live()) yield '\n';
          continue;
        }
        if (event.kind === 'library' || event.kind === 'discover') {
          if (!await this.verify(event, this.rules)) {
            this.revoke();
            return;
          }
        }
        if (signal.aborted || this.revoked || !this.viewer.live()) return;
        yield JSON.stringify(event) + '\n';
        cursor++;
        if (event.kind === 'finished') return;
      }
    } catch {
      if (!signal.aborted) this.revoke();
    } finally {
      this.readers--;
      if (!this.readers) this.detachedAt = Date.now();
    }
  }
}
