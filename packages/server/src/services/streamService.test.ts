import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDatabase } from '../db/db.js';
import { FolderRepository } from '../repositories/folderRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { PlaybackService } from './playbackService.js';
import { RangeError, StreamService } from './streamService.js';

const temporaryDirectories: string[] = [];
const cleanupActions: Array<() => void> = [];
afterEach(async () => { cleanupActions.splice(0).forEach((cleanup) => cleanup()); await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

async function createStream(filename = 'Example.2024.mp4') {
  const directory = await mkdtemp(join(tmpdir(), 'ottlib-')); temporaryDirectories.push(directory);
  const file = join(directory, filename); await writeFile(file, '0123456789');
  const db = createDatabase(directory); const folders = new FolderRepository(db); const movies = new MovieRepository(db); const folder = folders.create(directory);
  const now = new Date().toISOString(); const entry = movies.upsertScanned({ folderId: folder.id, path: file, filename, title: 'Example', year: 2024, size: 10, mtimeMs: (await stat(file)).mtimeMs, seenAt: now });
  const playback = new PlaybackService(movies);
  cleanupActions.push(() => db.close()); return { stream: new StreamService(playback), db, directory, id: entry.id };
}

describe('StreamService', () => {
  it('rejects a different file opened after restricted authorization, including range and HEAD requests', async()=>{
    const {stream,id,directory}=await createStream();
    const details=await stat(join(directory,'Example.2024.mp4'));
    const expected={identity:'previous',size:details.size,mtimeMs:details.mtimeMs};
    for (const body of [true,false])
      await expect(stream.open(id,'bytes=0-3',body,expected)).rejects.toThrow('Movie file is unavailable');
    expect(stream.active).toBe(false);
  });

  it('counts only active response bodies for background work',async()=>{
    const {stream,id}=await createStream();
    await stream.open(id,undefined,false);
    expect(stream.active).toBe(false);
    const response=await stream.open(id,'bytes=0-3',true);
    expect(stream.active).toBe(true);
    await new Promise<void>(resolve=>{
      response.stream!.once('close',resolve);
      response.stream!.destroy();
    });
    expect(stream.active).toBe(false);
  });

  it.each(['Example.mp4', '東京.mp4', 'दिल्ली.mp4', '🎬.mp4'])('serves full, HEAD and range responses over HTTP for %s', async (filename) => {
    const { db, directory, id } = await createStream(filename);
    const app = buildApp(db, directory, 0);
    try {
      const address = await app.listen({ host: '127.0.0.1', port: 0 });
      const url = `${address}/api/stream/${id}`;
      const full = await fetch(url);
      const head = await fetch(url, { method: 'HEAD' });
      const range = await fetch(url, { headers: { Range: 'bytes=0-3' } });
      expect([full.status, head.status, range.status]).toEqual([200, 200, 206]);
      for (const response of [full, head, range]) {
        expect(response.headers.get('content-disposition')).toBe('inline');
        expect(response.headers.get('content-type')).toBe('video/mp4');
      }
      expect([full, head, range].map((response) => response.headers.get('content-length'))).toEqual(['10', '10', '4']);
      expect(range.headers.get('content-range')).toBe('bytes 0-3/10');
      expect(await Promise.all([full.text(), head.text(), range.text()])).toEqual(['0123456789', '', '0123']);
    } finally { await app.close(); }
  });

  it('serves fixed, open-ended, and suffix ranges', async () => {
    const { stream, id } = await createStream();
    await expect(stream.open(id, 'bytes=0-3', false)).resolves.toMatchObject({ statusCode: 206, headers: { 'content-range': 'bytes 0-3/10', 'content-length': '4' } });
    await expect(stream.open(id, 'bytes=8-', false)).resolves.toMatchObject({ headers: { 'content-range': 'bytes 8-9/10' } });
    await expect(stream.open(id, 'bytes=-3', false)).resolves.toMatchObject({ headers: { 'content-range': 'bytes 7-9/10' } });
  });

  it('supports HEAD-style responses and rejects unsatisfiable ranges', async () => {
    const { stream, id } = await createStream();
    await expect(stream.open(id, undefined, false)).resolves.toMatchObject({ statusCode: 200, headers: { 'content-length': '10' }, stream: undefined });
    await expect(stream.open(id, 'bytes=10-11', false)).rejects.toBeInstanceOf(RangeError);
    await expect(stream.open(id, 'bytes=0-1,2-3', false)).rejects.toBeInstanceOf(RangeError);
  });
});
