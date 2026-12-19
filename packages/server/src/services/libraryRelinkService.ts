import { lstatSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { RelinkCandidate } from '@ottlib/shared';
import type { LibraryFileRow, MovieRepository } from '../repositories/movieRepository.js';
import { filenameEpisode } from '../library/filenameEpisode.js';
import { checkedFile, checkedFileSync } from './scanner/libraryFileCheck.js';
import { parseTitle } from './scanner/titleParser.js';
import type { CandidateFile } from './scanner/walker.js';

function matchingVersion(original: LibraryFileRow, file: { size: number; mtimeMs: number }): boolean {
  return file.size === original.size && Math.abs(file.mtimeMs - original.mtime_ms) <= 0.001;
}

function compatibleEpisode(original: LibraryFileRow, newName: string): boolean {
  const oldEpisode = original.season !== null && original.episode !== null
    ? { season: original.season, episode: original.episode } : filenameEpisode(original.raw_filename);
  const newEpisode = filenameEpisode(newName);
  if (oldEpisode === null || newEpisode === null) return false;
  if (newEpisode && original.metadata_media_type === 'movie') return false;
  return !oldEpisode || !newEpisode || (oldEpisode.season === newEpisode.season && oldEpisode.episode === newEpisode.episode);
}

async function pathGone(path: string): Promise<boolean> {
  try { await lstat(path); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
}

function pathGoneSync(path: string): boolean {
  try { lstatSync(path); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
}

export class LibraryRelinkService {
  public constructor(private readonly movies: MovieRepository) {}

  public async propose(file: CandidateFile, folderId: number, folderPath: string): Promise<boolean> {
    // A filesystem copy gets its own row. A single-link rename can retain the original row after confirmation.
    if (!file.fileIdentity || !file.singleLink || this.movies.hasPath(file.path)) return false;
    const originals = this.movies.filesByIdentity(file.fileIdentity);
    if (originals.length !== 1) return false;
    const [original] = originals;
    if (!matchingVersion(original, file) || !compatibleEpisode(original, file.filename) || !await pathGone(original.canonical_path)) return false;
    const current = checkedFileSync(folderPath, file.path);
    return Boolean(current?.singleLink && current.identity === original.file_identity && matchingVersion(original, current)
      && pathGoneSync(original.canonical_path) && this.movies.proposeRelink(original, folderId, file.path));
  }

  public async candidate(id: number): Promise<RelinkCandidate | null> {
    const proposal = await this.verifiedProposal(id);
    return proposal ? { path: proposal.relink_path } : null;
  }

  public confirm(id: number, path: string): boolean {
    const proposal = this.movies.pendingRelink(id);
    if (!proposal?.file_identity || proposal.relink_path !== path || this.movies.hasPath(path)) return false;
    if (this.movies.filesByIdentity(proposal.file_identity).length !== 1 || !compatibleEpisode(proposal, basename(path))) return false;
    const parsed = parseTitle(path);
    const file = checkedFileSync(proposal.relink_folder_path, path);
    if (!file?.singleLink || file.identity !== proposal.file_identity || !matchingVersion(proposal, file) || !pathGoneSync(proposal.canonical_path)) return false;
    return this.movies.confirmRelink(proposal, basename(path), parsed.title, parsed.year);
  }

  private async verifiedProposal(id: number) {
    const proposal = this.movies.pendingRelink(id);
    if (!proposal?.file_identity || this.movies.hasPath(proposal.relink_path)) return undefined;
    if (!(await pathGone(proposal.canonical_path))) return undefined;
    const file = await checkedFile(proposal.relink_folder_path, proposal.relink_path);
    if (!file?.singleLink || file.identity !== proposal.file_identity || !matchingVersion(proposal, file)) return undefined;
    if (this.movies.filesByIdentity(proposal.file_identity).length !== 1) return undefined;
    return compatibleEpisode(proposal, basename(proposal.relink_path)) ? proposal : undefined;
  }
}
