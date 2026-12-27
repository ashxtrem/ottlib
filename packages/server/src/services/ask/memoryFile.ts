import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { askLimits } from '../../config/ask.js';

function directory(parent: string, name: string, create: boolean) {
  const path = join(parent, name);
  if (create && !lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 });
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error('Unsafe memory directory');
  return info ? path : undefined;
}

/** Only app-managed, numeric profile directories. Nothing in this tree is served by Fastify. */
export class MemoryFiles {
  constructor(private readonly appData: string) {}

  private root(create: boolean) {
    const ai = directory(this.appData, 'ai', create);
    return ai && directory(ai, 'profiles', create);
  }

  sync(profile: number, markdown: string): boolean {
    if (!Number.isSafeInteger(profile) || profile <= 0 || Buffer.byteLength(markdown) > askLimits.memoryBytes) return false;
    let temp: string | undefined;
    try {
      const dir = directory(this.root(true)!, String(profile), true)!;
      const path = join(dir, 'MEMORY.md');
      const present = lstatSync(path, { throwIfNoEntry: false });
      if (present && (!present.isFile() || present.isSymbolicLink())) return false;
      if (present && present.size <= askLimits.memoryBytes && readFileSync(path, 'utf8') === markdown) return true;
      temp = join(dir, '.memory-' + randomUUID() + '.tmp');
      writeFileSync(temp, markdown, { flag: 'wx', mode: 0o600 });
      renameSync(temp, path);
      temp = undefined;
      return true;
    } catch {
      return false;
    } finally {
      if (temp) try { unlinkSync(temp); } catch { /* Cleanup retried at next startup. */ }
    }
  }

  private clean(root: string, id: string, keep: boolean) {
    const dir = directory(root, id, false);
    if (!dir) return;
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if ((!keep && file.name === 'MEMORY.md' || /^\.memory-[0-9a-f-]{36}\.tmp$/.test(file.name)) && file.isFile()) {
        unlinkSync(join(dir, file.name));
      }
    }
    if (!keep && !readdirSync(dir).length) rmdirSync(dir);
  }

  remove(profile: number) {
    if (!Number.isSafeInteger(profile) || profile <= 0) return;
    try {
      const root = this.root(false);
      if (root) this.clean(root, String(profile), false);
    } catch { /* A locked file is reconciled on restart. */ }
  }

  reconcile(stored: ReadonlySet<number>) {
    try {
      const root = this.root(false);
      if (root) for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!/^[1-9]\d*$/.test(entry.name) || !entry.isDirectory()) continue;
        try { this.clean(root, entry.name, stored.has(Number(entry.name))); } catch { /* Skip unsafe paths. */ }
      }
    } catch { /* SQLite is authoritative even if the mirror is unavailable. */ }
  }
}
