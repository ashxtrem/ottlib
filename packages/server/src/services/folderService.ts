import { realpath, stat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { FolderRepository } from '../repositories/folderRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';

export class FolderService {
  public constructor(private readonly folders: FolderRepository, private readonly movies: MovieRepository) {}
  public list() { return this.folders.list(); }
  public async add(path: string) {
    const canonicalPath = await realpath(resolve(path));
    const details = await stat(canonicalPath);
    if (!details.isDirectory()) throw new Error('Scan root must be an existing directory');
    const aliases = await Promise.all(this.folders.paths().map(async (storedPath) => {
      const resolved = await realpath(storedPath).catch(() => undefined);
      return resolved && relative(canonicalPath, resolved) === '' ? storedPath : undefined;
    }));
    return this.folders.create(aliases.find((alias) => alias !== undefined) ?? canonicalPath);
  }
  public remove(id: number): void { this.movies.markFolderMissing(id); this.folders.remove(id); }
}
