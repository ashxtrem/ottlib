import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import process from 'node:process';
import { cliBounds } from '../../config/askCli.js';

const windows = process.platform === 'win32';
const active = new Set<ChildProcess>();

function signalGroup(pid: number) {
  // launchOptions makes the Unix CLI the leader of its own process group.
  try { process.kill(-pid, 'SIGKILL'); } catch { /* No group remains. */ }
}

function live(child: ChildProcess): child is ChildProcess & { pid: number } {
  return child.exitCode === null && child.signalCode === null && !!child.pid && child.pid > 1;
}

function windowsCommand(pid: number) {
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  const args = ['/PID', String(pid), '/T', '/F'];
  const options = { shell: false, windowsHide: true, stdio: 'ignore' as const, timeout: cliBounds.terminateMs };
  return { exe, args, options };
}

/** Last resort when Node exits without awaiting the normal Fastify shutdown. */
function onExit() {
  for (const child of active) {
    if (!live(child)) continue;
    if (!windows) signalGroup(child.pid);
    else {
      const { exe, args, options } = windowsCommand(child.pid);
      try { spawnSync(exe, args, options); } catch { /* Still have the direct child handle below. */ }
      child.kill('SIGKILL');
    }
  }
}

export function trackTree(child: ChildProcess) {
  const pid = child.pid;
  if (!pid || pid <= 1) return;
  if (!active.size) process.once('exit', onExit);
  active.add(child);
  child.once('exit', () => {
    active.delete(child);
    if (!active.size) process.off('exit', onExit);
    // Descendants can keep the pipes open, or discard them and outlive the CLI.
    // Reap the Unix group immediately. Never pass a dead parent's PID to taskkill.
    if (!windows) signalGroup(pid);
  });
}

export async function killTree(child: ChildProcess): Promise<void> {
  if (!live(child)) return;
  if (!windows) signalGroup(child.pid);
  else {
    const { exe, args, options } = windowsCommand(child.pid);
    await new Promise<void>((resolve) => {
      const killer = spawn(exe, args, options);
      killer.once('error', () => resolve());
      killer.once('exit', () => resolve());
    }).catch(() => {});
  }
  if (live(child)) child.kill('SIGKILL');
}
