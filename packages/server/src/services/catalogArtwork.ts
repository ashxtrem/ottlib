import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { stat,readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { FfmpegBinary } from '../providers/transcode/ffmpegLocator.js';
import type { CatalogRepository } from '../repositories/catalogRepository.js';

const widths = { poster:[240,480], backdrop:[480,960,1280] };
type Art = keyof typeof widths;
const revision = (name:string) => createHash('sha256').update(name).digest('hex').slice(0,16);
export function variants(file: {id:number;poster:string|null;backdrop:string|null}) {
  const result: Record<string,string> = {};
  for (const kind of ['poster','backdrop'] as const) {
    const name = file[kind];
    if (name) for (const width of widths[kind])
      result[kind+width] = '/api/artwork/'+file.id+'/'+kind+'/'+width+'/'+revision(name);
  }
  return result;
}
export class CatalogArtwork {
  private busy = false;
  private cache = new Map<string,Buffer>();
  private bytes = 0;
  constructor(private readonly files: CatalogRepository, private readonly root:string,
    private readonly locate:()=>Promise<FfmpegBinary|null>, private readonly pressure:()=>boolean) {}
  async render(id:number, kind:Art, width:number, rev:string) {
    const name = this.files.artwork(id)?.[kind];
    if (!name || !/^[\w-]+\.(jpg|jpeg|webp|png)$/i.test(name) || !widths[kind].includes(width) || revision(name)!==rev) return;
    const key = [kind,width,rev].join('/');
    const cached = this.cache.get(key);
    if (cached) return cached;
    if (this.busy || this.pressure()) return null;
    this.busy = true;
    let directory: string|undefined;
    try {
      const path = join(this.root,kind+'s',name);
      if ((await stat(path)).size > 16*1024*1024) return;
      const binary = await this.locate();
      if (!binary || this.pressure()) return null;
      directory = await mkdtemp(join(tmpdir(),'ott-art-'));
      const destination = join(directory,'variant.jpg');
      const result = await binary.run(['-nostdin','-v','error','-max_alloc','67108864','-threads','1','-protocol_whitelist','file',
        '-f','image2','-i',path,'-vf','scale='+width+':1920:force_original_aspect_ratio=decrease','-frames:v','1','-threads','1',destination],4000);
      if (result.code || (await stat(destination)).size > 2*1024*1024) return;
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
