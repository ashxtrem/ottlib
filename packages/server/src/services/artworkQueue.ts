import { artworkLimits as limits } from '../config/artwork.js';

type Result = Buffer | null | undefined;
type Render = (live: () => boolean) => Promise<Result>;
interface Job {
  optional: boolean;
  render: Render;
  waiters: Set<() => boolean>;
  done: Promise<Result>;
  finish: (value: Result) => void;
  timeout: NodeJS.Timeout;
}

/** One encoder. Reserve space for cards and periodically admit the oldest waiting still. */
export class ArtworkQueue {
  private readonly pending = new Map<string, Job>();
  private running?: Job;
  private cards = 0;

  submit(key: string, optional: boolean, render: Render, live: () => boolean, signal?: AbortSignal) {
    if (signal?.aborted) return;
    let job = this.pending.get(key);
    if (!job) {
      if (this.pending.size >= limits.jobs ||
          (optional && [...this.pending.values()].filter(j => j.optional).length >= limits.optionalJobs)) return null;
      let finish!: Job['finish'];
      const done = new Promise<Result>(resolve => { finish = resolve; });
      const timeout = setTimeout(() => this.remove(key, null), limits.waitMs);
      job = { optional, render, waiters: new Set(), done, finish, timeout };
      this.pending.set(key, job);
    }
    const submitted = job;
    const cancel = () => {
      submitted.waiters.delete(live);
      if (!submitted.waiters.size && submitted !== this.running && this.pending.get(key) === submitted) this.remove(key, undefined);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    job.waiters.add(live);
    this.pump();
    return job.done.finally(() => signal?.removeEventListener('abort', cancel));
  }

  private remove(key: string, value: Result) {
    const job = this.pending.get(key)!;
    clearTimeout(job.timeout);
    this.pending.delete(key);
    job.finish(value);
  }

  private pump() {
    if (this.running || !this.pending.size) return;
    const waiting = [...this.pending];
    const [key, job] = waiting.find(([, j]) => j.optional === (this.cards >= limits.cardsPerStill)) ?? waiting[0];
    this.cards = job.optional ? 0 : this.cards + 1;
    this.running = job;
    clearTimeout(job.timeout);
    const live = () => [...job.waiters].some(check => check());
    void job.render(live).catch(() => null).then(value => {
      this.remove(key, value);
      this.running = undefined;
      this.pump();
    });
  }
}
