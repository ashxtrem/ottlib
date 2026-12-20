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
  for (const kind of ['poster','backdrop','still','fallback'] as const) {
    if ((kind==='still' && !episode) || (kind==='fallback' && file.backdrop)) continue;
    const name = source(file,kind);
    if (name) for (const width of widths[kind])
      result[kind+width] = '/api/artwork/'+file.id+'/'+kind+'/'+width+'/'+revision(name);
  }
  return result;
}
export class CatalogArtwork {
  private busy = false;
  private cache = new Map<string,Buffer>();
  private bytes = 0;
  constructor(private readonly files: Pick<CatalogRepository,'artwork'>, private readonly root:string,
    private readonly locate:()=>Promise<FfmpegBinary|null>, private readonly pressure:()=>boolean,
    private readonly playback:Pick<PlaybackService,'movieFile'>) {}
  async render(id:number, kind:Art, width:number, rev:string,profile:number) {
    const file=this.files.artwork(id,profile);
    const name=file && source(file,kind);
    if (!name || !widths[kind].includes(width) || revision(name)!==rev) return;
    const key = [kind,width,rev].join('/');
    const cached = this.cache.get(key);
    if (cached) return cached;
    if (this.busy || this.pressure()) return null;
    this.busy = true;
    let directory: string|undefined;
    try {
      let input:string[];
      if (kind==='still') {
        const movie=await this.playback.movieFile(id);
        input=['-protocol_whitelist','file','-skip_frame','nokey','-ss','2','-i',movie.path];
      } else if (kind==='fallback') {
        const colors=['273859','183945','3a304a','263b38'];
        input=['-f','lavfi','-i','color=c=0x'+colors[id%4]+':s=480x270,drawgrid=w=48:h=48:t=1:c=white@0.04'];
      } else {
        if (!/^[\w-]+\.(jpg|jpeg|webp|png)$/i.test(name)) return;
        const path = join(this.root,kind+'s',name);
        if ((await stat(path)).size > 16*1024*1024) return;
        input=['-protocol_whitelist','file','-f','image2','-i',path];
      }
      const binary = await this.locate();
      if (!binary || this.pressure()) return null;
      directory = await mkdtemp(join(tmpdir(),'ott-art-'));
      const destination = join(directory,'variant.jpg');
      if (this.pressure()) return null;
      const result = await binary.run(['-nostdin','-v','error','-max_alloc','67108864','-threads','1','-filter_threads','1',
        ...input,'-vf','scale='+width+':1920:force_original_aspect_ratio=decrease','-frames:v','1','-threads','1','-fs','2097152',destination],4000);
      if (result.code!==0 || (await stat(destination)).size > 2*1024*1024) return;
      const bytes = await readFile(destination);
      this.cache.set(key,bytes);
      this.bytes += bytes.length;
      while (this.bytes > 32*1024*1024 || this.cache.size > 256) {
        const oldest = this.cache.keys().next().value!;
        this.bytes -= this.cache.get(oldest)!.length;
        this.cache.delete(oldest);
      }
      return bytes;
    } catch { return; }
    finally {
      this.busy = false;
      if (directory) await rm(directory,{recursive:true,force:true}).catch(()=>undefined);
    }
  }
}
