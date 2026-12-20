import { unlinkSync } from 'node:fs';
import type { LibraryFileRow, MovieRepository } from '../repositories/movieRepository.js';
import { filenameEpisode } from '../library/filenameEpisode.js';
import { checkedFile, checkedFileSync } from './scanner/libraryFileCheck.js';
import { isWithinRoot } from './scanner/walker.js';

export type DeleteCopyResult = { ok: true; survivorId: number } | { ok: false; status: 403 | 404 | 409; error: string };

function episodeOf(movie: LibraryFileRow): string | null {
  const filename = filenameEpisode(movie.raw_filename);
  if (movie.metadata_media_type === 'movie') {
    return filename === undefined && movie.season === null && movie.episode === null ? 'movie' : null;
  }
  if (movie.metadata_media_type !== 'tv' || movie.season === null || movie.episode === null || filename === null) return null;
  if (!Number.isInteger(movie.season) || movie.season < 0 || !Number.isInteger(movie.episode) || movie.episode <= 0) return null;
  if (filename && (filename.season !== movie.season || filename.episode !== movie.episode)) return null;
  return `tv:${movie.season}:${movie.episode}`;
}

function equivalent(left: LibraryFileRow, right: LibraryFileRow): boolean {
  if (left.metadata_status !== 'matched' || right.metadata_status !== 'matched') return false;
  const episode = episodeOf(left);
  if (episode === null || episode !== episodeOf(right)) return false;
  const leftImdb = left.imdb_id?.trim();
  const rightImdb = right.imdb_id?.trim();
  const leftProviderId = left.provider_id?.trim();
  const rightProviderId = right.provider_id?.trim();
  const sameProvider = Boolean(left.metadata_source?.trim()) && left.metadata_source === right.metadata_source;
  const imdbIds = leftImdb && rightImdb;
  const providerIds = sameProvider && leftProviderId && rightProviderId;
  if (imdbIds && leftImdb !== rightImdb) return false;
  if (providerIds && leftProviderId !== rightProviderId) return false;
  return Boolean((imdbIds && /^tt\d+$/i.test(leftImdb ?? '')) || providerIds);
}

function currentFile(movie: LibraryFileRow, file: ReturnType<typeof checkedFileSync>): boolean {
  return Boolean(file?.identity && movie.file_identity === file.identity && movie.size === file.size
    && Math.abs(movie.mtime_ms - file.mtimeMs) <= 0.001);
}

function availableRow(movie: LibraryFileRow): boolean {
  return !movie.missing && Boolean(movie.enabled && movie.file_identity);
}

export class LibraryDeletionService {
  private queue: Promise<unknown> = Promise.resolve();

  public constructor(private readonly movies: MovieRepository, private readonly sameCut:(a:number,b:number)=>boolean = ()=>true) {}

  public async eligibleCopies(ids: number[]): Promise<Map<number, number[]>> {
    const candidates = await Promise.all(ids.map(async (id) => {
      const row = this.movies.libraryFile(id);
      if (!row || !availableRow(row)) return undefined;
      return currentFile(row, await checkedFile(row.folder_path, row.canonical_path)) ? row : undefined;
    }));
    const rows = candidates.filter((row): row is LibraryFileRow => row !== undefined);
    const eligible = new Map<number, number[]>();
    for (const row of rows) {
      const copies = rows.filter((other) => row.file_identity !== other.file_identity && equivalent(row, other) && this.sameCut(row.id,other.id));
      if (copies.length) eligible.set(row.id, copies.map((copy) => copy.id));
    }
    return eligible;
  }

  public deleteCopy(id: number): Promise<DeleteCopyResult> {
    const result = this.queue.then(() => this.deleteSerialized(id));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private deleteSerialized(id: number): DeleteCopyResult {
    const movie = this.movies.libraryFile(id);
    if (!movie) return { ok: false, status: 404, error: 'Movie not found' };
    if (!isWithinRoot(movie.folder_path, movie.canonical_path)) return { ok: false, status: 403, error: 'The file is outside its library folder.' };
    if (!availableRow(movie) || !currentFile(movie, checkedFileSync(movie.folder_path, movie.canonical_path)))
      return { ok: false, status: 409, error: 'The selected file is missing, changed, or could not be verified.' };

    for (const copyId of this.movies.findDuplicateIds(id)) {
      const copy = this.movies.libraryFile(copyId);
      if (!copy || !availableRow(copy) || !equivalent(movie, copy) || !this.sameCut(movie.id,copy.id) || copy.file_identity === movie.file_identity) continue;
      if (!currentFile(copy, checkedFileSync(copy.folder_path, copy.canonical_path))) continue;
      if (!currentFile(movie, checkedFileSync(movie.folder_path, movie.canonical_path))) break;
      try {
        unlinkSync(movie.canonical_path);
      } catch (error) {
        return { ok: false, status: 409, error: `The file could not be deleted (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).` };
      }
      this.movies.deleteMovie(id);
      return { ok: true, survivorId: copyId };
    }
    return { ok: false, status: 409, error: 'This may be the only copy. No distinct, equivalent file could be verified.' };
  }
}
