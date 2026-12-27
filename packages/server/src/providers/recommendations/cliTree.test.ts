import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

// Use a standalone emitter for shutdown. Never signal Vitest or the operating system.
const native = vi.hoisted(() => ({ spawnSync: vi.fn(), spawn: vi.fn(), signal: vi.fn() }));
vi.mock('node:child_process', () => native);
vi.mock('node:process', () => ({ default: Object.assign(new EventEmitter(), {
  platform: 'win32', env: {}, kill: native.signal
}) }));

async function fixture(platform: string) {
  vi.clearAllMocks();
  vi.resetModules();
  const { default: server } = await import('node:process');
  expect(server.kill).toBe(native.signal);
  Object.assign(server, { platform });
  const { trackTree, killTree } = await import('./cliTree.js');
  const child = Object.assign(new EventEmitter(), {
    pid: 43123, exitCode: null, signalCode: null, kill: vi.fn()
  }) as unknown as ChildProcess;
  trackTree(child);
  expect(server.listenerCount('exit')).toBe(1);
  return { child, server, killTree };
}

describe('CLI trees', () => {
  it('reaps the detached Unix group immediately after the leader exits even if pipes stay open', async () => {
    const { child, server } = await fixture('linux');
    child.emit('exit', 0);
    expect(native.signal).toHaveBeenCalledWith(-43123, 'SIGKILL');
    expect(server.listenerCount('exit')).toBe(0);
    expect(native.spawnSync).not.toHaveBeenCalled();
  });

  it('reaps just the active Unix group when the server exits', async () => {
    const { server } = await fixture('darwin');
    server.emit('exit', 0);
    expect(native.signal).toHaveBeenCalledExactlyOnceWith(-43123, 'SIGKILL');
  });

  it('uses a hidden, bounded, synchronous Windows tree stop at server exit', async () => {
    const { server, child } = await fixture('win32');
    server.emit('exit', 0);
    expect(native.spawnSync).toHaveBeenCalledWith(expect.stringMatching(/System32[\\/]taskkill\.exe$/),
      ['/PID', '43123', '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore', timeout: 2000 });
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    expect(native.signal).not.toHaveBeenCalled();
  });

  it('does not target an exited Windows PID on timeout or at server exit', async () => {
    const { server, child, killTree } = await fixture('win32');
    Object.assign(child, { exitCode: 0 });
    child.emit('exit', 0);
    expect(server.listenerCount('exit')).toBe(0);
    await killTree(child);
    server.emit('exit', 0);
    expect(native.spawn).not.toHaveBeenCalled();
    expect(native.spawnSync).not.toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
    expect(native.signal).not.toHaveBeenCalled();
  });
});
