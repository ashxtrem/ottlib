import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { artworkLimits as limits } from '../config/artwork.js';
import { checkedFile } from './scanner/libraryFileCheck.js';

export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const image = /^([a-f0-9]{64})-([a-f0-9]{64})\.jpg$/;
const partial = /^[a-f0-9-]{36}\.part$/;
interface Entry { name: string; size: number; time: number }

/** Reads can overlap. Only the single render worker publishes and evicts entries. */
export class ArtworkCache {
  private readonly memory = new Map<string, Buffer>();
  private readonly disk = new Map<string, Entry>();
  private memorySize = 0;
  private diskSize = 0;
  private ready?: Promise<boolean>;
  private readonly dir: string;

  constructor(private readonly root: string) {
    this.dir = join(root, 'artwork-cache-v1');
  }

  private remember(key: string, bytes: Buffer) {
    this.memorySize += bytes.length - (this.memory.get(key)?.length ?? 0);
    this.memory.delete(key);
    this.memory.set(key, bytes);
    while (this.memorySize > limits.memoryBytes || this.memory.size > limits.memoryEntries) {
      const [oldest, value] = this.memory.entries().next().value!;
      this.memory.delete(oldest);
      this.memorySize -= value.length;
    }
  }

  private async available() {
    if (!this.root) return false;
    this.ready ??= this.load().catch(() => false);
    return await this.ready && (await lstat(this.dir)).isDirectory();
  }

  private async load() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.dir)).isDirectory()) return false;
    const entries: Entry[] = [];
    for (const name of await readdir(this.dir)) {
      const path = join(this.dir, name);
      if (partial.test(name)) await unlink(path);
      if (!image.test(name)) continue;
      const info = await lstat(path);
      if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > limits.variantBytes) {
        await unlink(path);
        continue;
      }
      entries.push({ name, size: info.size, time: info.mtimeMs });
    }
    for (const entry of entries.sort((a,b) => b.time - a.time)) {
      const key = entry.name.slice(0, 64);
      if (this.disk.has(key) || this.diskSize + entry.size > limits.diskBytes || this.disk.size >= limits.diskEntries) {
        await unlink(join(this.dir, entry.name));
      } else {
        this.disk.set(key, entry);
        this.diskSize += entry.size;
      }
    }
    return true;
  }

  async get(key: string) {
    const hit = this.memory.get(key);
    if (hit) {
      this.remember(key, hit);
      return hit;
    }
    try {
      if (!await this.available()) return;
      const entry = this.disk.get(key);
      if (!entry) return;
      const path = join(this.dir, entry.name);
      const file = await checkedFile(this.root, path);
      if (!file?.singleLink || file.size !== entry.size) return;
      const bytes = await readFile(path);
      if (bytes.length !== entry.size || bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 ||
          bytes.readUInt16BE(bytes.length - 2) !== 0xffd9 || entry.name !== key + '-' + digest(bytes) + '.jpg') return;
      entry.time = Date.now();
      this.remember(key, bytes);
      return bytes;
    } catch { return; }
  }

  async put(key: string, bytes: Buffer) {
    if (bytes.length === 0 || bytes.length > limits.variantBytes) return;
    this.remember(key, bytes);
    try {
      if (!await this.available()) return;
      const victims = [...this.disk].sort((a,b) => a[1].time - b[1].time);
      if (this.disk.has(key)) victims.unshift([key, this.disk.get(key)!]);
      for (const [id, entry] of victims) {
        if (!this.disk.has(id)) continue;
        if (id !== key && this.diskSize + bytes.length <= limits.diskBytes && this.disk.size < limits.diskEntries) break;
        await unlink(join(this.dir, entry.name)).catch((e: NodeJS.ErrnoException) => {
          if (e.code !== 'ENOENT') throw e;
        });
        this.disk.delete(id);
        this.diskSize -= entry.size;
      }
      const name = key + '-' + digest(bytes) + '.jpg';
      const temp = join(this.dir, randomUUID() + '.part');
      try {
        await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
        await rename(temp, join(this.dir, name));
      } finally {
        await unlink(temp).catch(() => undefined);
      }
      this.disk.set(key, { name, size: bytes.length, time: Date.now() });
      this.diskSize += bytes.length;
    } catch { /* A read-only cache must not prevent delivery. */ }
  }
}
