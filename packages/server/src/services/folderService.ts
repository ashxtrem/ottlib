import { realpath, stat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { FolderRepository } from '../repositories/folderRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';

export class FolderService {
  public constructor(private readonly folders: FolderRepository, private readonly movies: MovieRepository) {}
  public list() { return this.folders.list(); }
  public async add(path: string) {
    const requestedPath = resolve(path);
    const canonicalPath = await realpath(requestedPath);
    const details = await stat(canonicalPath);
    if (!details.isDirectory()) throw new Error('Scan root must be an existing directory');
    const paths = this.folders.paths();
    const equivalent = await Promise.all(paths.map(async (storedPath) => {
      const resolved = await realpath(storedPath).catch(() => undefined);
      return resolved !== undefined && relative(canonicalPath, resolved) === '';
    }));
    const aliases = paths.filter((_, index) => equivalent[index]);
    const selected = aliases.find((alias) => resolve(alias) === requestedPath)
      ?? aliases.find((alias) => resolve(alias) === canonicalPath)
      ?? aliases[0] ?? canonicalPath;
    for (const folder of this.folders.list()) {
      if (folder.path !== selected && aliases.includes(folder.path)) this.remove(folder.id);
    }
    return this.folders.create(selected);
  }
  public remove(id: number): void { this.movies.markFolderMissing(id); this.folders.remove(id); }
}
