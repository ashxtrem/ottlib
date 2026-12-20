import { artworkLimits as limits } from '../config/artwork.js';
import { ArtworkCache, digest } from './artworkCache.js';
import { ArtworkQueue } from './artworkQueue.js';
import type { ArtworkAccess, ArtworkRequest } from './artworkAccess.js';
import { checkedFile } from './scanner/libraryFileCheck.js';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { stat,readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { FfmpegBinary } from '../providers/transcode/ffmpegLocator.js';
import type { CatalogRepository } from '../repositories/catalogRepository.js';
import type { PlaybackService } from './playbackService.js';

const widths = { poster:[240,480], backdrop:[480,960,1280], still:[480,960],fallback:[480] };
type Source=NonNullable<ReturnType<CatalogRepository['artwork']>>;
type Art = keyof typeof widths;
const revision = (name:string) => createHash('sha256').update(name).digest('hex').slice(0,16);
function source(file:Source,kind:Art) {
  if (kind==='still') return file.episode && file.watched && !file.missing ? ['still-v2',file.id,file.physicalEdition,file.size,file.mtime].join('/') : null;
  if (kind==='fallback') return 'fallback-v1-'+(file.id%4);
  return file[kind];
}
export function variants(file:Source,episode=false) {
  const result: Record<string,string> = {};
  if (file.missing) return result;
  for (const kind of ['poster','backdrop','still','fallback'] as const) {
    if ((kind==='still' && !episode) || (kind==='fallback' && file.backdrop)) continue;
    const name = source(file,kind);
    if (name) for (const width of widths[kind])
      result[kind+width] = '/api/artwork/'+file.id+'/'+kind+'/'+width+'/'+revision(name);
  }
  return result;
}

export class CatalogArtwork {
  private readonly queue = new ArtworkQueue();
  private readonly cache: ArtworkCache;
  private requests = 0;

  constructor(private readonly files: Pick<CatalogRepository,'artwork'>, private readonly root:string,
    private readonly locate:()=>Promise<FfmpegBinary|null>, private readonly pressure:()=>boolean,
    private readonly playback:Pick<PlaybackService,'movieFile'>, private readonly access: Pick<ArtworkAccess, 'bind'>) {
    this.cache = new ArtworkCache(root);
  }

  async render(id:number, kind:Art, width:number, rev:string, profile:number, request: ArtworkRequest = {}) {
    if (!widths[kind].includes(width) || request.signal?.aborted) return;
    if (this.requests >= limits.requests) return null;
    this.requests++;
    try {
      const scope = this.access.bind(id, profile, request, kind === 'still');
      const snapshot = () => {
        const file = this.files.artwork(id, profile);
        const name = file && source(file, kind);
        if (!file || file.missing || !name || revision(name) !== rev) return;
        return { name, edition: file.physicalEdition, size: file.size, mtime: file.mtime };
      };
      const file = snapshot();
      if (!file || !scope.live()) return;
      const live = () => {
        try { return !request.signal?.aborted && scope.live() && JSON.stringify(snapshot()) === JSON.stringify(file); }
        catch { return false; }
      };
      const path = kind === 'poster' || kind === 'backdrop' ? join(this.root, kind+'s', file.name) : undefined;
      if (path && !/^[\w-]+\.(jpg|jpeg|webp|png)$/i.test(file.name)) return;
      const inspect = async () => {
        const media = await scope.media();
        if (!media) return;
        const art = path && await checkedFile(this.root, path);
        if (path && (!art || !art.singleLink || !art.size || art.size > limits.sourceBytes)) return;
        return { media, art };
      };
      const version = await inspect();
      if (!version || !live()) return;
      const current = async () => JSON.stringify(await inspect()) === JSON.stringify(version);
      const key = (size: number) => digest(JSON.stringify([scope.namespace, id, kind, size, rev, file, version]));
      const target = key(width);
      const cached = await this.cache.get(target);
      if (request.signal?.aborted) return;
      if (cached) return await current() && live() ? cached : undefined;
      if (!live()) return;
      const render = async (wanted: () => boolean) => {
        if (!wanted() || !await current() || !wanted()) return;
        // A concurrent miss may have completed during the disk lookup.
        const existing = await this.cache.get(target);
        if (existing) return existing;
        if (this.pressure()) return null;
        const binary = await this.locate();
        if (!binary) return;
        if (!wanted() || this.pressure()) return null;
        const movie = kind === 'still' ? await this.playback.movieFile(id,
          typeof version.media === 'object' ? version.media : undefined) : undefined;
        const bytes = await this.encode(binary, id, width, path, movie?.path, async () => await current() && wanted());
        if (bytes && wanted() && await current() && wanted()) await this.cache.put(target, bytes);
        return bytes;
      };
      let result = this.pressure() ? null : await this.queue.submit(target, kind === 'still', render, live, request.signal);
      if (request.signal?.aborted) return;
      if (!result && live()) {
        for (const smaller of widths[kind].filter(w => w < width).reverse()) {
          const fallback = await this.cache.get(key(smaller));
          if (request.signal?.aborted) return;
          if (fallback) { result = fallback; break; }
        }
      }
      return await current() && live() ? result : undefined;
    } catch { return; }
    finally { this.requests--; }
  }

  private async encode(binary: FfmpegBinary, id: number, width: number, path: string | undefined,
    movie: string | undefined, current: () => Promise<boolean>) {
    const colors = ['273859','183945','3a304a','263b38'];
    const input = movie ? ['-protocol_whitelist','file','-skip_frame','nokey','-ss','2','-i',movie]
      : path ? ['-protocol_whitelist','file','-f','image2','-pattern_type','none','-i',path]
      : ['-f','lavfi','-i','color=c=0x'+colors[id%4]+':s=480x270,drawgrid=w=48:h=48:t=1:c=white@0.04'];
    const directory = await mkdtemp(join(tmpdir(),'ott-art-'));
    try {
      const destination = join(directory,'variant.jpg');
      if (!await current()) return;
      if (this.pressure()) return null;
      const result = await binary.run(['-nostdin','-v','error','-max_alloc','67108864','-threads','1','-filter_threads','1',
        ...input,'-vf','scale='+width+':1920:force_original_aspect_ratio=decrease','-frames:v','1','-threads','1',
        '-fs',String(limits.variantBytes),destination],limits.renderMs);
      if (result.code !== 0 || (await stat(destination)).size > limits.variantBytes) return;
      const bytes = await readFile(destination);
      if (bytes.length >= 4 && bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(bytes.length-2) === 0xffd9) return bytes;
    } finally {
      await rm(directory,{recursive:true,force:true}).catch(()=>undefined);
    }
  }
}
