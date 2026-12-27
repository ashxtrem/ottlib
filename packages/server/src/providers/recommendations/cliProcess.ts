import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AskProviderId } from '@ottlib/shared/ask';
import { cliBounds } from '../../config/askCli.js';
import { childEnvironment } from './cliDiscovery.js';
import { killTree, trackTree } from './cliTree.js';
import { ProviderError, providerFailure } from './RecommendationProvider.js';

export interface CliChannel {
  readonly cwd: string;
  readonly lines: AsyncIterator<string>;
  write(data: string): void;
  end(): void;
  /** Request a protocol-level interrupt before closing the pipes on cancellation. */
  interruptWith(message: string | undefined): void;
  close(): Promise<void>;
}

export type OpenCli = (id: AskProviderId, file: string, args: string[], signal: AbortSignal) => Promise<CliChannel>;

const windows = process.platform === 'win32';

export function launchOptions(id: AskProviderId, cwd: string) {
  return {
    cwd, env: childEnvironment(id, cwd),
    shell: false, windowsHide: true, detached: !windows,
    stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe']
  };
}

class PipedCli implements CliChannel {
  readonly lines: AsyncIterator<string>;
  private interrupt?: string;
  private failure?: ProviderError;
  private readonly finished: Promise<void>;
  private closed = false;
  private closing?: Promise<void>;
  private readonly lifetime: NodeJS.Timeout;
  private readonly idle: NodeJS.Timeout;

  constructor(readonly cwd: string, private child: ChildProcessWithoutNullStreams, private signal: AbortSignal) {
    trackTree(child);
    this.lines = this.readLines();
    this.finished = new Promise((resolve) => child.once('close', () => { this.closed = true; resolve(); }));
    child.once('error', () => this.fail('unavailable'));
    child.stdin.on('error', () => { if (!this.closing) this.fail('provider_failed'); });
    child.stdout.on('error', () => { if (!this.closing) this.fail('provider_failed'); });
    child.stderr.on('error', () => { if (!this.closing) this.fail('provider_failed'); });
    let bytes = 0;
    child.stderr.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > cliBounds.stderrBytes) this.fail('protocol_error');
    });
    this.lifetime = setTimeout(() => this.fail('timeout'), cliBounds.runMs);
    this.idle = setTimeout(() => this.fail('timeout'), cliBounds.idleMs);
    signal.addEventListener('abort', this.cancel, { once: true });
    if (signal.aborted) this.cancel();
  }

  private cancel = () => this.fail('cancelled');

  private fail(code: string) {
    this.failure ??= new ProviderError(code);
    void this.close();
  }

  write(data: string) {
    if (this.failure) throw this.failure;
    if (this.closing || !this.child.stdin.writable) throw new ProviderError('provider_failed');
    if (Buffer.byteLength(data) > cliBounds.responseLineBytes) throw new ProviderError('protocol_error');
    this.child.stdin.write(data);
  }

  end() { this.child.stdin.end(); }
  interruptWith(message: string | undefined) { this.interrupt = message; }

  private async *readLines(): AsyncGenerator<string> {
    let total = 0;
    let pending = Buffer.alloc(0);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    try {
      for await (const chunk of this.child.stdout) {
        if (this.failure) throw this.failure;
        this.idle.refresh();
        total += chunk.length;
        if (total > cliBounds.stdoutBytes) throw new ProviderError('protocol_error');
        const buffer = Buffer.concat([pending, chunk]);
        let start = 0;
        for (let newline = buffer.indexOf(10); newline >= 0; newline = buffer.indexOf(10, start)) {
          if (this.failure) throw this.failure;
          if (newline - start > cliBounds.responseLineBytes) throw new ProviderError('protocol_error');
          const line = decoder.decode(buffer.subarray(start, newline)).trim();
          start = newline + 1;
          if (line) yield line;
        }
        if (buffer.length - start > cliBounds.responseLineBytes) throw new ProviderError('protocol_error');
        pending = buffer.subarray(start);
      }
      if (this.failure) throw this.failure;
      if (pending.length) {
        const line = decoder.decode(pending).trim();
        if (line) yield line;
      }
      await this.finished;
      if (this.failure) throw this.failure;
      if (this.child.exitCode !== 0) throw new ProviderError('provider_failed');
    } catch (error) {
      throw this.failure ?? providerFailure(error, this.signal);
    }
  }

  close(): Promise<void> {
    return this.closing ??= this.dispose();
  }

  private async dispose(): Promise<void> {
    clearTimeout(this.lifetime);
    clearTimeout(this.idle);
    this.signal.removeEventListener('abort', this.cancel);
    if (!this.closed) {
      if (this.interrupt && this.child.stdin.writable) this.child.stdin.write(this.interrupt);
      // Keep the Windows parent alive until taskkill can address its tree. A CLI can
      // otherwise exit immediately on EOF and leave children we cannot safely identify.
      const force = windows && !!this.failure && !this.interrupt;
      if (!force && !(windows && this.interrupt)) this.child.stdin.end();
      this.child.stdout.resume();
      const grace = this.interrupt ? cliBounds.terminateMs : 350;
      let timer: NodeJS.Timeout | undefined;
      if (!force) await Promise.race([this.finished, new Promise<void>((resolve) => { timer = setTimeout(resolve, grace); })]);
      clearTimeout(timer);
      if (!this.closed) {
        await killTree(this.child);
        this.child.stdout.destroy();
        this.child.stderr.destroy();
        this.child.stdin.destroy();
        await this.finished;
      }
    }
    await rm(this.cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

export const openCli: OpenCli = async (id, file, args, signal) => {
  if (signal.aborted) throw new ProviderError('cancelled');
  const cwd = await mkdtemp(join(tmpdir(), 'ottlib-ask-'));
  try {
    if (signal.aborted) throw new ProviderError('cancelled');
    const child = spawn(file, args, launchOptions(id, cwd));
    return new PipedCli(cwd, child, signal);
  } catch (error) {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
    throw providerFailure(error, signal);
  }
};

/** Bounded, non-interactive metadata queries such as --version. */
export async function capture(open: OpenCli, id: AskProviderId, file: string, args: string[], signal: AbortSignal): Promise<string> {
  const cli = await open(id, file, args, signal);
  try {
    cli.end();
    const lines: string[] = [];
    for (let item = await cli.lines.next(); !item.done; item = await cli.lines.next()) lines.push(item.value);
    return lines.join('\n');
  } finally { await cli.close(); }
}
