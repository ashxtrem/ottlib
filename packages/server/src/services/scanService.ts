import { resolve } from 'node:path';
import { FolderRepository } from '../repositories/folderRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { ScanRunRepository } from '../repositories/scanRunRepository.js';
import { SettingRepository } from '../repositories/settingRepository.js';
import type { ScanProbeStatus, ScanRun } from '@ottlib/shared';
import { MetadataMatchService } from './metadataMatchService.js';
import { MediaInfoService } from './mediaInfoService.js';
import type { CreditsService } from './credits/creditsService.js';
import type { PictureAreaService } from './pictureArea/pictureAreaService.js';
import { parseTitle } from './scanner/titleParser.js';
import { LibraryRelinkService } from './libraryRelinkService.js';
import { checkedFileSync } from './scanner/libraryFileCheck.js';
import { walkMovies } from './scanner/walker.js';

export class ScanService {
  public constructor(private readonly folders: FolderRepository, private readonly movies: MovieRepository, private readonly runs: ScanRunRepository, private readonly settings: SettingRepository, private readonly matcher: MetadataMatchService, private readonly mediaInfo: MediaInfoService, private readonly pictureArea: Pick<PictureAreaService, 'runPending'>, private readonly credits: Pick<CreditsService, 'runPending'>) {}

  public probeStatus(): ScanProbeStatus { return { unresolved: this.movies.unresolvedProbeCount() }; }

  public start(): ScanRun {
    const active = this.runs.active('scan'); if (active) return active;
    const run = this.runs.create('scan'); void this.execute(run.id); return run;
  }

  private async execute(runId: number): Promise<void> {
    let found = 0; let processed = 0; let titlesAdded = 0; const errors: string[] = [];
    const settings = this.settings.get();
    const relink = new LibraryRelinkService(this.movies);
    for (const folder of this.folders.list().filter((item) => item.enabled)) {
      const seenAt = new Date().toISOString(); let completed = false;
      try {
        for await (const candidate of walkMovies(folder.path, settings.extensions, settings.ignoredPatterns, settings.excludedFolders)) {
          if (!this.folders.get(folder.id)?.enabled) break;
          found += 1;
          const proposed = await relink.propose(candidate, folder.id, folder.path);
          if (!this.folders.get(folder.id)?.enabled) break;
          if (proposed) {
            this.runs.progress(runId, found, ++processed, titlesAdded);
            continue;
          }
          const current = checkedFileSync(folder.path, candidate.path);
          if (!current || current.identity !== candidate.fileIdentity || current.size !== candidate.size || current.mtimeMs !== candidate.mtimeMs) {
            this.runs.progress(runId, found, ++processed, titlesAdded);
            continue;
          }
          const parsed = parseTitle(candidate.path);
          const result = this.movies.upsertScanned({ folderId: folder.id, path: resolve(candidate.path), filename: candidate.filename, title: parsed.title, year: parsed.year, size: candidate.size, mtimeMs: candidate.mtimeMs, fileIdentity: candidate.fileIdentity, seenAt });
          processed += 1; if (result.inserted) titlesAdded += 1; this.runs.progress(runId, found, processed, titlesAdded);
          if (result.needsProbe) await this.mediaInfo.refresh(result.id, candidate.path);
          if (result.needsMatch) await this.matcher.suggest(result.id, undefined, { autoAccept: true });
        }
        completed = true;
      } catch (error) { errors.push(`${folder.path}: ${error instanceof Error ? error.message : 'scan failed'}`); }
      if (completed) this.movies.markMissingNotSeen(folder.id, seenAt);
    }
    this.runs.finish(runId, errors.length ? 'failed' : 'completed', errors.length ? errors.join('\n') : null);
    this.startPictureDetection();
    this.startCreditsPass();
  }

  /** The credits chapter pass runs on its own after the scan, like picture detection. */
  private startCreditsPass(): void {
    try { void this.credits.runPending().catch((error) => console.error('Credits chapter pass failed', error)); }
    catch (error) { console.error('Credits chapter pass failed', error); }
  }

  /** Picture-area detection runs in its own pass after the scan; the scan never waits for it and never sees its errors. */
  private startPictureDetection(): void {
    try { void this.pictureArea.runPending().catch((error) => console.error('Picture area detection failed', error)); }
    catch (error) { console.error('Picture area detection failed', error); }
  }
}
