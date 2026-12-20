import { MediaMarkers } from './mediaMarkers.js';
import { versionKey, matchesVersion, type ScannedVersion } from './scanner/fileIdentity.js';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import type { PictureArea, PlaybackRequest, PlaybackSource } from '@ottlib/shared';
import { mimeTypes, subtitleMimeTypes } from '../config/defaults.js';
import { MovieRepository, type PlaybackMovie } from '../repositories/movieRepository.js';
import { isWithinRoot } from './scanner/walker.js';
import { findExternalSubtitleFiles, type ExternalSubtitleFile } from './scanner/externalSubtitleScanner.js';
import { LanPlaylist } from '../providers/playback/lanPlaylist.js';
import { LocalLaunch } from '../providers/playback/localLaunch.js';
import type { LocalPlaybackHandoff } from '../providers/playback/PlaybackHandoff.js';
import { SubtitleLibraryService, downloadedSubtitleOrder } from './subtitles/subtitleLibraryService.js';
import type { PlaybackPlanner } from './playbackPlanner.js';
import type { EmbeddedSubtitleService } from './embeddedSubtitleService.js';
import type { CreditsResolver } from './credits/creditsResolver.js';
import { PlaybackUnavailableError } from './playbackUnavailable.js';
import { readSubripAsWebVtt, SubtitleFormatError } from './subtitles/subripWebVtt.js';

export interface SubtitleFile { path: string; mimeType: string }

function subtitleMimeType(path: string): string | undefined { return subtitleMimeTypes[extname(path).slice(1).toLowerCase()]; }

/** The movie row is gone, flagged missing, outside its folder, or its file cannot be read; routes answer 404. */
export class MovieUnavailableError extends Error {
  public constructor() { super('Movie file is unavailable'); }
}

export class PlaybackService {
  private readonly playlist = new LanPlaylist();
  /** [streamQuery] adds the per-movie key external players need when an access PIN is set ('' otherwise). */
  public constructor(private readonly movies: MovieRepository, private readonly streamQuery: (id: number) => string = () => '', private readonly subtitleLibrary?: SubtitleLibraryService, private readonly local: LocalPlaybackHandoff = new LocalLaunch(), private readonly planner?: PlaybackPlanner, private readonly embedded?: EmbeddedSubtitleService, private readonly creditsResolver?: CreditsResolver, private readonly manualMarkers=false) {}

  public async movieFile(id: number, expected?:ScannedVersion): Promise<PlaybackMovie> {
    const movie = this.movies.playbackMovie(id);
    if (!movie || movie.missing || !isWithinRoot(movie.folderPath, movie.path)) throw new MovieUnavailableError();
    const details=await stat(movie.path,{bigint:true}).catch(() => { throw new MovieUnavailableError(); });
    if (expected && !matchesVersion(details,expected)) throw new MovieUnavailableError();
    return movie;
  }
  public hasVlc(): boolean { return this.local.hasVlc(); }
  public async playLocal(id: number, startSec = 0): Promise<void> { this.local.open(await this.movieFile(id), startSec); }
  public async reveal(id: number): Promise<void> { this.local.reveal(await this.movieFile(id)); }
  public async playlistFor(id: number, origin: string, startSec = 0, grantQuery = this.streamQuery(id)): Promise<string> {
    return this.playlist.playlist(origin, await this.movieFile(id), grantQuery, startSec);
  }

  /** What an embedded player should load. URLs are server-relative; the client resolves them against its server origin. */
  public async source(id: number, profileId: number | undefined, request?: PlaybackRequest, deviceId?: string, expected?:ScannedVersion): Promise<PlaybackSource> {
    const file = await this.movieFile(id,expected); const query = this.streamQuery(id);
    // Planned first: it may probe the file, and the duration below comes from that probe.
    if (request && !this.planner) {
      throw new PlaybackUnavailableError('Server video conversion is unavailable.');
    }
    const plan = request ? await this.planner?.plan(file, profileId, request, deviceId,expected && versionKey(expected)) : undefined;
    const movie = this.movies.get(id, profileId);
    const downloaded = expected ? [] : await this.subtitleLibrary?.list(id) ?? [];
    const subtitles = expected ? [] : (await this.sideloadableSubtitles(file)).filter(subtitle => !downloaded.some(record => record.sidecar_path === subtitle.path)).map(({ track }) => ({
      url: `/api/movies/${id}/subtitles/${track.order}${query}`, language: track.language, codec: track.codec, title: track.title, isForced: track.isForced, isHearingImpaired: track.isHearingImpaired
    }));
    // Only a capability request (the web player) lists the embedded text tracks; Android reads them from the file itself in direct play.
    const extracted = !plan ? [] : (this.embedded?.textTracks(id) ?? []).map((track) => ({
      url: `/api/movies/${id}/subtitles/embedded/${track.order}.vtt${query}`, language: track.language, codec: 'WEBVTT', title: track.title, isForced: track.isForced, isHearingImpaired: track.isHearingImpaired
    }));
    // The legacy credits contract has no end time. In manual mode it cannot express
    // bounded chapters or distinguish an ambiguous chapter from a learned estimate.
    const legacyCredits=this.creditsResolver?.credits(id) ?? null;
    const suppressLegacy=this.manualMarkers && !new MediaMarkers(this.movies).canSkipToEnd(id,legacyCredits);
    const direct: PlaybackSource = {
      kind: 'direct', streamUrl: `/api/stream/${id}${query}`, mimeType: mimeTypes[extname(file.filename).slice(1).toLowerCase()] ?? 'application/octet-stream',
      durationMs: movie?.mediaInfo?.durationMs ?? null, resumePositionMs: movie?.resumePositionMs ?? null, subtitles: [...subtitles, ...extracted, ...downloaded.map(record => this.subtitleLibrary!.source(record))],
      pictureArea: plan?.burnSubtitleOrder != null ? null : this.pictureFractions(id, movie?.mediaInfo?.width, movie?.mediaInfo?.height),
      credits: suppressLegacy ? null : legacyCredits,
      autoSkipCredits: suppressLegacy ? false : this.creditsResolver?.autoSkip(id, profileId) ?? false,
      // Always with a query string (the stream key, or a bare '?'), so the client only appends `&t=<ms>`.
      framePreviewUrl: `/api/movies/${id}/frame${query || '?'}`
    };
    if (!plan) return direct;
    const { hls, ...details } = plan;
    return { ...direct, ...(hls ? { kind: 'hls' as const, streamUrl: hls.playlistUrl, mimeType: 'application/vnd.apple.mpegurl', sessionUrl: hls.sessionUrl } : {}), ...details };
  }

  /** The detected picture as fractions of the frame; null when not detected or the frame size is unknown. */
  private pictureFractions(id: number, frameWidth: number | null | undefined, frameHeight: number | null | undefined): PictureArea | null {
    const area = this.movies.getPictureArea(id);
    if (!area || !frameWidth || !frameHeight) return null;
    const clamp = (value: number): number => Math.min(1, Math.max(0, value));
    return { x: clamp(area.x / frameWidth), y: clamp(area.y / frameHeight), width: clamp(area.width / frameWidth), height: clamp(area.height / frameHeight) };
  }

  public async subtitleFile(id: number, order: number): Promise<SubtitleFile> {
    if (order >= downloadedSubtitleOrder && this.subtitleLibrary) { await this.movieFile(id); return this.subtitleLibrary.file(id, order); }
    const file = (await this.sideloadableSubtitles(await this.movieFile(id))).find(({ track }) => track.order === order);
    if (!file) throw new Error('Subtitle file is unavailable');
    return { path: file.path, mimeType: subtitleMimeType(file.path)! };
  }

  public async subtitleWebVtt(id: number, order: number): Promise<string> {
    const file = await this.subtitleFile(id, order);
    if (file.mimeType !== subtitleMimeTypes.srt) throw new SubtitleFormatError('Expected a SubRip subtitle');
    return readSubripAsWebVtt(file.path);
  }

  private async sideloadableSubtitles(movie: PlaybackMovie): Promise<ExternalSubtitleFile[]> {
    return (await findExternalSubtitleFiles(movie.path)).filter((file) => subtitleMimeType(file.path) && isWithinRoot(movie.folderPath, file.path));
  }
}
