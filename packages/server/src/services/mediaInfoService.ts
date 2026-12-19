import { MediaTrackRepository } from '../repositories/mediaTrackRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { MediaProbeService } from './mediaProbeService.js';
import { findExternalSubtitleTracks } from './scanner/externalSubtitleScanner.js';

export class MediaInfoService {
  private readonly inFlight = new Map<number, { path: string; revision: string; work: Promise<void> }>();

  public constructor(private readonly movies: MovieRepository, private readonly tracks: MediaTrackRepository, private readonly probe: MediaProbeService) {}

  public async refresh(movieId: number, filePath: string): Promise<void> {
    const active = this.inFlight.get(movieId);
    const revision = this.movies.probeRevision(movieId, filePath);
    if (!revision) return;
    if (active) {
      await active.work;
      if (active.path !== filePath || active.revision !== revision) await this.refresh(movieId, filePath);
      return;
    }
    const work = this.probeFile(movieId, filePath, revision).finally(() => { this.inFlight.delete(movieId); });
    this.inFlight.set(movieId, { path: filePath, revision, work });
    return work;
  }

  private async probeFile(movieId: number, filePath: string, revision: string): Promise<void> {
    this.movies.clearMediaInfo(movieId);
    this.tracks.clearForMovie(movieId);
    try {
      const probed = await this.probe.probe(filePath);
      const externalSubtitles = await findExternalSubtitleTracks(filePath);
      if (revision !== this.movies.probeRevision(movieId, filePath)) return;
      this.movies.applyMediaInfo(movieId, probed.mediaInfo);
      this.tracks.replaceForMovie(movieId, [...probed.tracks, ...externalSubtitles]);
    } catch (error) {
      if (revision !== this.movies.probeRevision(movieId, filePath)) return;
      this.movies.markMediaProbeFailed(movieId, error instanceof Error ? error.message : 'Media probe failed');
    }
  }
}
