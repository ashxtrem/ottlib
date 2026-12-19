import { unlinkSync } from 'node:fs';
import type { LibraryFileRow, MovieRepository } from '../repositories/movieRepository.js';
import { filenameEpisode } from '../library/filenameEpisode.js';
import { checkedFile } from './scanner/libraryFileCheck.js';
import { isWithinRoot } from './scanner/walker.js';

export type DeleteCopyResult = { ok: true } | { ok: false; status: 403 | 404 | 409; error: string };

function episodeOf(movie: LibraryFileRow): string | null {
  const filename = filenameEpisode(movie.raw_filename);
  if (movie.metadata_media_type !== 'tv') {
    return filename === undefined && movie.season === null && movie.episode === null ? 'movie' : null;
  }
  if (movie.season === null || movie.episode === null || movie.episode <= 0 || filename === null) return null;
  if (filename && (filename.season !== movie.season || filename.episode !== movie.episode)) return null;
  return `tv:${movie.season}:${movie.episode}`;
}

function equivalent(left: LibraryFileRow, right: LibraryFileRow): boolean {
  if (left.metadata_status !== 'matched' || right.metadata_status !== 'matched') return false;
  const episode = episodeOf(left);
  if (episode === null || episode !== episodeOf(right)) return false;
  const imdbIds = left.imdb_id && right.imdb_id;
  const providerIds = left.metadata_source && left.metadata_source === right.metadata_source && left.provider_id && right.provider_id;
  if (imdbIds && left.imdb_id !== right.imdb_id) return false;
  if (providerIds && left.provider_id !== right.provider_id) return false;
  return Boolean(imdbIds || providerIds);
}

async function availableFile(movie: LibraryFileRow) {
  if (movie.missing || !movie.enabled) return undefined;
  const file = await checkedFile(movie.folder_path, movie.canonical_path);
  if (!file?.identity || (movie.file_identity && file.identity !== movie.file_identity)) return undefined;
  return movie.size === file.size && Math.abs(movie.mtime_ms - file.mtimeMs) <= 0.001 ? file : undefined;
}

export class LibraryDeletionService {
  private queue: Promise<unknown> = Promise.resolve();

  public constructor(private readonly movies: MovieRepository) {}

  public async eligibleIds(ids: number[]): Promise<number[]> {
    const files = await Promise.all(ids.map(async (id) => {
      const row = this.movies.libraryFile(id);
      return row ? { row, file: await availableFile(row) } : undefined;
    }));
    return files.flatMap((target) => target?.file && files.some((other) => other?.file
      && other.file.identity !== target.file?.identity && equivalent(target.row, other.row)) ? [target.row.id] : []);
  }

  public deleteCopy(id: number): Promise<DeleteCopyResult> {
    const result = this.queue.then(() => this.deleteSerialized(id));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async deleteSerialized(id: number): Promise<DeleteCopyResult> {
    const movie = this.movies.libraryFile(id);
    if (!movie) return { ok: false, status: 404, error: 'Movie not found' };
    if (!isWithinRoot(movie.folder_path, movie.canonical_path)) return { ok: false, status: 403, error: 'The file is outside its library folder.' };
    const original = await availableFile(movie);
    if (!original) return { ok: false, status: 409, error: 'The selected file is missing, changed, or could not be verified.' };

    for (const copyId of this.movies.findDuplicateIds(id)) {
      const copy = this.movies.libraryFile(copyId);
      if (!copy || !equivalent(movie, copy)) continue;
      const target = await availableFile(movie);
      const survivor = await availableFile(copy);
      if (!target || !survivor || target.identity !== original.identity || survivor.identity === target.identity) continue;
      if (!this.unchanged(movie) || !this.unchanged(copy)) continue;
      try {
        unlinkSync(movie.canonical_path);
      } catch (error) {
        return { ok: false, status: 409, error: `The file could not be deleted (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).` };
      }
      this.movies.deleteMovie(id);
      return { ok: true };
    }
    return { ok: false, status: 409, error: 'This may be the only copy. No distinct, equivalent file could be verified.' };
  }

  private unchanged(movie: LibraryFileRow): boolean {
    return JSON.stringify(movie) === JSON.stringify(this.movies.libraryFile(movie.id));
  }
}
