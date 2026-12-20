import type { AudioTrackSource, BurnInSubtitle, MediaTrack, PlaybackMode, PlaybackRequest } from '@ottlib/shared';
import { MediaTrackRepository } from '../repositories/mediaTrackRepository.js';
import { MovieRepository, type PlaybackMovie, type ProbedMediaInfo } from '../repositories/movieRepository.js';
import { readKeyframes } from '../providers/keyframes/keyframeRegistry.js';
import { MediaInfoService } from './mediaInfoService.js';
import { audioTracksOf, decidePlayback, isImageSubtitle, type PlaybackDecision } from './playbackDecider.js';
import type { HlsSessionOpener } from './hls/sessionOpener.js';
import { PlaybackUnavailableError } from './playbackUnavailable.js';

/** What a capability request adds to the plain direct answer. */
export interface PlaybackPlan {
  mode: PlaybackMode;
  reasons: string[];
  audioTracks: AudioTrackSource[];
  audioOrder?: number;
  burnInSubtitles: BurnInSubtitle[];
  burnSubtitleOrder?: number;
  /** Set for remux/transcode: the HLS playlist and the URL that stops the session. */
  hls?: { playlistUrl: string; sessionUrl: string };
}

export interface PlaybackPlannerOptions {
  movies: MovieRepository;
  tracks: MediaTrackRepository;
  /** Probes a file that has not been probed yet. */
  mediaInfo: MediaInfoService;
  /** Opens remux/transcode sessions when conversion is available. */
  sessions?: HlsSessionOpener;
  ffmpegAvailable?: () => Promise<boolean>;
  /** Reads keyframe times from the container index; defaults to the registered readers. */
  keyframes?: (path: string, container: string | null) => Promise<number[] | null>;
}

function audioSource(track: MediaTrack): AudioTrackSource {
  return { order: track.order, language: track.language, title: track.title, codec: track.codec, channels: track.channels, isDefault: track.isDefault };
}

/** Turns a playback request into a decision and, when the file cannot play as it is, an HLS session. */
export class PlaybackPlanner {
  public constructor(private readonly options: PlaybackPlannerOptions) {}

  public async plan(file: PlaybackMovie, profileId: number | undefined, request: PlaybackRequest, deviceId?: string, sourceVersion?:string): Promise<PlaybackPlan> {
    const known = await this.knownMovie(file, profileId);
    const info = known?.mediaInfo ?? null;
    if (!info) {
      if (request.forceVideoTranscode || request.maxHeight || !request.containers?.length) {
        throw new PlaybackUnavailableError('The server could not read the video information required for compatible playback.');
      }
      return this.describe('direct', ['probe-failed'], []);
    }
    const tracks = this.options.tracks.listByMovieIds([file.id]).get(file.id) ?? [];
    const ffmpegAvailable = Boolean(this.options.sessions) && await (this.options.ffmpegAvailable?.() ?? Promise.resolve(false));
    // Assume a keyframe index exists first; it is only read (a file scan) when the answer could be remux.
    let keyframes: number[] | null = null;
    let decision = decidePlayback({ info, tracks, hasKeyframes: true, ffmpegAvailable, request, filename: file.filename });
    if (decision.mode === 'remux') {
      keyframes = await (this.options.keyframes ?? readKeyframes)(file.path, info.container).catch(() => null);
      if (!keyframes?.length) decision = decidePlayback({ info, tracks, hasKeyframes: false, ffmpegAvailable, request, filename: file.filename });
    }
    const plan = this.describe(decision.mode, decision.reasons, tracks, decision);
    if (decision.mode === 'direct') return plan;
    const audioChannels = tracks.find((track) => track.type === 'audio' && track.order === decision.audioOrder)?.channels ?? null;
    // The first open (no startMs yet) starts ffmpeg at the viewer's resume point, where the player will seek first.
    const startMs = request.startMs ?? known?.resumePositionMs ?? undefined;
    const handle = await this.options.sessions!.open({
      movie: file, sourceVersion, mediaInfo: info, decision, deviceId, startMs, keyframesMs: decision.mode === 'remux' ? keyframes ?? [] : [], maxHeight: request.maxHeight, audioChannels
    });
    return { ...plan, hls: handle };
  }

  private describe(mode: PlaybackMode, reasons: string[], tracks: MediaTrack[], decision?: PlaybackDecision): PlaybackPlan {
    return {
      mode, reasons, audioTracks: audioTracksOf(tracks).map(audioSource),
      ...(decision?.audioOrder != null ? { audioOrder: decision.audioOrder } : {}),
      burnInSubtitles: tracks.filter((track) => track.source === 'embedded' && isImageSubtitle(track)).map((track) => ({
        order: track.order, language: track.language, title: track.title, codec: track.codec, isForced: track.isForced
      })),
      ...(decision?.burnSubtitleOrder != null ? { burnSubtitleOrder: decision.burnSubtitleOrder } : {})
    };
  }

  /** The movie as this viewer sees it (probe result, resume point), running ffprobe once if it has no probe yet. */
  private async knownMovie(file: PlaybackMovie, profileId: number | undefined): Promise<{ mediaInfo: ProbedMediaInfo | null; resumePositionMs: number | null } | null> {
    const known = this.options.movies.get(file.id, profileId);
    if (known?.mediaInfo) return known;
    await this.options.mediaInfo.refresh(file.id, file.path);
    return this.options.movies.get(file.id, profileId) ?? null;
  }
}
