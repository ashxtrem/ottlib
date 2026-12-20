import { lstat, realpath } from 'node:fs/promises';
import type { MarkerAnalysis } from '@ottlib/shared/household';
import type { MovieRepository,LibraryFileRow } from '../../repositories/movieRepository.js';
import type { FfmpegBinary } from '../../providers/transcode/ffmpegLocator.js';
import { isWithinRoot } from '../scanner/walker.js';
import { fileIdentity,fileMtimeMs } from '../scanner/fileIdentity.js';
import { ProfileError } from '../profileError.js';

// Require a single run of distinct one-second audio blocks at the same position in all three episodes.
// Different edits, silence, partial runs and multiple candidates are deliberately inconclusive.
export function repeatedIntro(samples:string[][]):MarkerAnalysis['candidate'] {
  if (samples.length!==3 || samples.some(s=>s.length!==180)) return null;
  const [first,second,third]=samples;
  let start=-1;
  let candidate:MarkerAnalysis['candidate']=null;
  for (let i=0;i<first.length;i++) {
    if (first[i]===second[i] && first[i]===third[i]) {
      if (start<0) start=i;
      continue;
    }
    if (start>=0 && i-start>=15) {
      if (candidate || i-start>120 || new Set(first.slice(start,i)).size!==i-start) return null;
      candidate={kind:'intro',startMs:start*1000,endMs:i*1000,source:'repeated',confidence:0.9};
    }
    start=-1;
  }
  return start>=0 && first.length-start>=15 ? null : candidate;
}

async function current(file:LibraryFileRow) {
  if (!file.enabled || file.missing || !file.file_identity) return false;
  const stat=await lstat(file.canonical_path,{bigint:true});
  return stat.isFile() && fileIdentity(stat)===file.file_identity && Number(stat.size)===file.size &&
    Math.abs(fileMtimeMs(stat)-file.mtime_ms)<0.001 &&
    isWithinRoot(await realpath(file.folder_path),await realpath(file.canonical_path));
}

export class MarkerTrial {
  private running=false;
  private next=0;
  constructor(private readonly movies:MovieRepository, private readonly locate:()=>Promise<FfmpegBinary|null>,
    private readonly busy:()=>boolean) {}

  async review(id:number):Promise<MarkerAnalysis> {
    const none={candidate:null};
    if (this.running || this.busy() || Date.now()<this.next) throw new ProfileError(429,'Try again when idle.');
    const data=this.movies.markerData(id);
    if (!data?.duration || data.duration<600000 || data.ranges || !data.chapters ||
        JSON.parse(data.chapters).markers.length) return none;
    const files=this.movies.trialEpisodes(id);
    if (files.length!==3 || new Set(files.map(f=>f?.file_identity)).size!==3) return none;
    this.running=true;
    this.next=Date.now()+60000;
    try {
      const binary=await this.locate();
      if (!binary) return none;
      const samples:string[][]=[];
      for (const file of files) {
        if (!file || this.busy() || !await current(file)) return none;
        const result=await binary.run(['-nostdin','-v','error','-max_alloc','67108864','-threads','1',
          '-filter_threads','1','-protocol_whitelist','file','-t','180','-i',file.canonical_path,
          '-map','0:a:0','-vn','-af','aresample=8000,aformat=channel_layouts=mono,asetnsamples=n=8000:p=0',
          '-frames:a','180','-f','framehash','-'],8000);
        if (result.code!==0 || this.busy() || !await current(file)) return none;
        const lines=result.stdout.split(/\r?\n/).filter(l=>/^0,/.test(l));
        const hashes=lines.map(l=>l.split(',').at(-1)!.trim());
        if (hashes.some(hash=>!/^[a-f0-9]{64}$/i.test(hash))) return none;
        samples.push(hashes);
      }
      if (JSON.stringify(this.movies.trialEpisodes(id))!==JSON.stringify(files) ||
          this.movies.markerData(id)?.ranges!==null) return none;
      return {candidate:repeatedIntro(samples)};
    } catch { return none; }
    finally { this.running=false; }
  }
}
