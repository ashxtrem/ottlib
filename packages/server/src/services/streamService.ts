import { open, type FileHandle } from 'node:fs/promises';
import { matchesVersion, fileMtimeMs, type ScannedVersion } from './scanner/fileIdentity.js';
import { extname } from 'node:path';
import { mimeTypes } from '../config/defaults.js';
import { MovieUnavailableError, PlaybackService } from './playbackService.js';

export interface StreamResponse { statusCode: 200 | 206; headers: Record<string, string>; stream?: ReturnType<FileHandle['createReadStream']> }
export class RangeError extends Error { public constructor(public readonly size: number) { super('Requested range is not satisfiable'); } }

export class StreamService {
  private readers=0;
  get active() { return this.readers>0; }

  private read(file:FileHandle,range?:{start:number;end:number}) {
    const stream=file.createReadStream(range);
    this.readers++;
    stream.once('close',()=>{this.readers--;});
    return stream;
  }

  public constructor(private readonly playback: PlaybackService) {}
  public async open(id: number, range: string | undefined, includeBody: boolean,
    expected?:ScannedVersion): Promise<StreamResponse> {
    const movie = await this.playback.movieFile(id);
    const file=await open(movie.path,'r').catch(()=>{ throw new MovieUnavailableError(); });
    let streaming=false;
    try {
      // Read from the descriptor we checked, even if the path is replaced after authorization.
      const details=await file.stat({bigint:true});
      const size=Number(details.size);
      const mtime=fileMtimeMs(details);
      if (expected && !matchesVersion(details,expected)) throw new MovieUnavailableError();
      const extension = extname(movie.filename).slice(1).toLowerCase();
      const headers: Record<string, string> = {
        'accept-ranges': 'bytes', 'content-type': mimeTypes[extension] ?? 'application/octet-stream',
        'content-disposition': 'inline',
        'last-modified': details.mtime.toUTCString(), etag: `W/"${size}-${Math.floor(mtime)}"`
      };
      const parsed=range ? parseRange(range,size) : undefined;
      if (parsed) headers['content-range']=`bytes ${parsed.start}-${parsed.end}/${size}`;
      headers['content-length']=String(parsed ? parsed.end-parsed.start+1 : size);
      const stream=includeBody ? this.read(file,parsed) : undefined;
      streaming=!!stream;
      return {statusCode:parsed ? 206 : 200,headers,stream};
    } finally {
      if (!streaming) await file.close();
    }
  }
}

function parseRange(header: string, size: number): { start: number; end: number } {
  if (!header.startsWith('bytes=') || header.includes(',')) throw new RangeError(size);
  const [startPart, endPart] = header.slice(6).split('-'); if (startPart === undefined || endPart === undefined) throw new RangeError(size);
  if (!startPart) { const suffix = Number(endPart); if (!Number.isInteger(suffix) || suffix <= 0) throw new RangeError(size); return { start: Math.max(0, size - suffix), end: size - 1 }; }
  const start = Number(startPart); const end = endPart ? Number(endPart) : size - 1;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= size || end < start) throw new RangeError(size);
  return { start, end: Math.min(end, size - 1) };
}
