import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { registerMediaStatic } from './routes/mediaStatic.js';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { FolderRepository } from './repositories/folderRepository.js';
import { MovieRepository } from './repositories/movieRepository.js';
import { MovieExtrasRepository } from './repositories/movieExtrasRepository.js';
import { ScanRunRepository } from './repositories/scanRunRepository.js';
import { SettingRepository } from './repositories/settingRepository.js';
import { WatchStateRepository } from './repositories/watchStateRepository.js';
import { ShelfRepository } from './repositories/shelfRepository.js';
import { ShelfMovieRepository } from './repositories/shelfMovieRepository.js';
import { MediaTrackRepository } from './repositories/mediaTrackRepository.js';
import { PlaybackGenerationRepository } from './repositories/playbackGenerationRepository.js';
import { PlaybackProgressRepository } from './repositories/playbackProgressRepository.js';
import { AccessPinRepository } from './repositories/accessPinRepository.js';
import { AuthSessionRepository } from './repositories/authSessionRepository.js';
import { FolderService } from './services/folderService.js';
import { MetadataMatchService } from './services/metadataMatchService.js';
import { PlaybackService } from './services/playbackService.js';
import { PlaybackPlanner } from './services/playbackPlanner.js';
import type { HlsSessionOpener } from './services/hls/sessionOpener.js';
import { FfmpegLocator, type FfmpegBinary } from './providers/transcode/ffmpegLocator.js';
import { EncoderRegistry } from './providers/transcode/encoderRegistry.js';
import { TranscodeSessionService } from './services/hls/transcodeSessionService.js';
import { TranscodeInfoService } from './services/transcodeInfoService.js';
import { registerHlsRoutes } from './routes/hls.js';
import { registerEmbeddedSubtitleRoutes } from './routes/embeddedSubtitles.js';
import { registerFrameRoutes } from './routes/frames.js';
import { FrameService } from './services/frames/frameService.js';
import { EmbeddedSubtitleService } from './services/embeddedSubtitleService.js';
import { PosterCacheService } from './services/posterCacheService.js';
import { ScanService } from './services/scanService.js';
import { CreditsService } from './services/credits/creditsService.js';
import { PictureAreaService } from './services/pictureArea/pictureAreaService.js';
import { SchedulerService } from './services/schedulerService.js';
import { ServerInfoService } from './services/serverInfoService.js';
import { SettingsService } from './services/settingsService.js';
import { StreamService } from './services/streamService.js';
import { LibraryService } from './services/libraryService.js';
import { ShelfService } from './services/shelfService.js';
import { MediaInfoService } from './services/mediaInfoService.js';
import { MediaProbeService } from './services/mediaProbeService.js';
import { PlaybackProgressService } from './services/playbackProgressService.js';
import { DisplacedViewerStateRepository } from './repositories/displacedViewerStateRepository.js';
import { CatalogIdentity } from './services/catalogIdentity.js';
import { IdentityChangeRepository } from './repositories/identityChangeRepository.js';
import { CatalogRepository } from './repositories/catalogRepository.js';
import { CatalogTitleRepository } from './repositories/catalogTitleRepository.js';
import { CatalogSearchRepository } from './repositories/catalogSearchRepository.js';
import { ProfileListRepository } from './repositories/profileListRepository.js';
import { InstallationRepository } from './repositories/installationRepository.js';
import { ProfilePreferenceRepository } from './repositories/profilePreferenceRepository.js';
import { SavedFilterRepository } from './repositories/savedFilterRepository.js';
import { CatalogProjection } from './services/catalogProjection.js';
import { CatalogService } from './services/catalogService.js';
import { CatalogFeed } from './services/catalogFeed.js';
import { ArtworkAccess } from './services/artworkAccess.js';
import { CatalogArtwork } from './services/catalogArtwork.js';
import { ProfilePolicyRepository } from './repositories/profilePolicyRepository.js';
import { HouseholdPolicy } from './services/householdPolicy.js';
import { RemoteRelay } from './services/remoteRelay.js';
import { MarkerTrial } from './services/credits/markerTrial.js';
import { MediaMarkers } from './services/mediaMarkers.js';
import { registerHousehold } from './routes/household.js';
import { registerHouseholdGuard } from './routes/householdGuard.js';
import { registerCatalogRoutes } from './routes/catalog.js';
import { NextPlaybackService } from './services/nextPlaybackService.js';
import { registerNextPlaybackRoutes } from './routes/nextPlayback.js';
import { AccessPinService } from './services/accessPinService.js';
import { registerFolderRoutes } from './routes/folders.js';
import { registerLibraryRoutes } from './routes/library.js';
import { LibraryDeletionService } from './services/libraryDeletionService.js';
import { registerRecommendationRoutes } from './routes/recommendations.js';
import { registerCollectionRoutes } from './routes/collections.js';
import { CollectionService } from './services/collectionService.js';
import { CollectionRepository } from './repositories/collectionRepository.js';
import { registerSuggestionRoutes } from './routes/suggestions.js';
import { SuggestionService } from './services/suggestions/suggestionService.js';
import { SuggestionCacheRepository } from './repositories/suggestionCacheRepository.js';
import { UnownedTitleService } from './services/suggestions/unownedTitleService.js';
import { TitleDetailsCacheRepository } from './repositories/titleDetailsCacheRepository.js';
import { OwnedTitleRepository } from './repositories/ownedTitleRepository.js';
import { RecommendationService } from './services/recommendations/recommendationService.js';
import { RecommendationSignalRepository } from './repositories/recommendationSignalRepository.js';
import { registerPlaybackRoutes } from './routes/playback.js';
import { registerPlaybackProgressRoutes } from './routes/playbackProgress.js';
import { registerScanRoutes } from './routes/scan.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { registerStreamRoutes } from './routes/stream.js';
import { registerShelfRoutes } from './routes/shelves.js';
import { registerTorrentRoutes } from './routes/torrents.js';
import { registerFindRoutes } from './routes/find.js';
import { FindHandoffService } from './services/findHandoffService.js';
import { HashlarkLink } from './providers/find/hashlarkLink.js';
import type { FindHandoff } from './providers/find/FindHandoff.js';
import { findMode } from '@ottlib/shared';
import { registerAuthRoutes } from './routes/auth.js';
import { registerAuthGuard } from './routes/authGuard.js';
import { registerMaintenanceGuard } from './routes/maintenanceGuard.js';
import { registerRequestLogging, requestLoggingOptions } from './routes/requestLogging.js';
import { QbittorrentClient } from './providers/torrent/qbittorrentClient.js';
import { QbittorrentSearch } from './providers/torrent/qbittorrentSearch.js';
import { QbittorrentTorrents } from './providers/torrent/qbittorrentTorrents.js';
import { TorrentSearchService } from './services/torrentSearchService.js';
import { TorrentHandoffService } from './services/torrentHandoffService.js';
import { TorrentConnectionService } from './services/torrentConnectionService.js';
import { TorrentDownloadService } from './services/torrentDownloadService.js';
import { releasePreferences } from './services/torrent/releaseScore.js';
import { UpgradeCandidateService } from './services/torrent/upgradeCandidateService.js';
import { MovieUpgradeRepository } from './repositories/movieUpgradeRepository.js';
import { DownloadedSubtitleRepository } from './repositories/downloadedSubtitleRepository.js';
import { SubtitleLibraryService } from './services/subtitles/subtitleLibraryService.js';
import { SubtitleService } from './services/subtitles/subtitleService.js';
import { subtitleProviders } from './providers/subtitles/subtitleProviders.js';
import { registerSubtitleRoutes } from './routes/subtitles.js';
import { ProfileRepository } from './repositories/profileRepository.js';
import { ProfileSessionRepository } from './repositories/profileSessionRepository.js';
import { ProfileError } from './services/profileError.js';
import { ProfilePinCheck } from './services/profilePinCheck.js';
import { ProfileService } from './services/profileService.js';
import { ProfileSessionService } from './services/profileSessionService.js';
import { LocalResetService } from './services/localResetService.js';
import { registerProfileContext, sendProfileError } from './routes/profileContext.js';
import { registerProfileRoutes } from './routes/profiles.js';
import { HideRepository } from './repositories/hideRepository.js';
import { PlaybackHistoryRepository } from './repositories/playbackHistoryRepository.js';
import { HideService } from './services/hideService.js';
import { PlaybackHistoryService } from './services/playbackHistoryService.js';
import { registerHideRoutes } from './routes/hides.js';
import { registerPlayRoutes } from './routes/plays.js';
import { AutoSkipRepository } from './repositories/autoSkipRepository.js';
import { CreditsResolver } from './services/credits/creditsResolver.js';
import { CreditsEditService } from './services/credits/creditsEditService.js';
import { registerCreditsRoutes } from './routes/credits.js';
import { BackupRepository } from './repositories/backupRepository.js';
import { BackupScheduler } from './services/backupScheduler.js';
import { BackupService } from './services/backupService.js';
import { registerBackupRoutes } from './routes/backups.js';
import { HealthService } from './services/health/healthService.js';
import { healthChecks } from './services/health/healthChecks.js';
import { LatestRelease } from './services/health/latestRelease.js';
import { checkTmdbKey } from './services/settingsService.js';
import { readAppVersion } from './config/appVersion.js';
import { registerHealthRoutes } from './routes/health.js';
import { startTitleExtrasBackfill } from './services/titleExtrasBackfill.js';
import { createMetadataProviders } from './providers/metadata/metadataProviders.js';
import { createAskModule, type AskModule } from './askModule.js';
import type { RecommendationProvider } from './providers/recommendations/RecommendationProvider.js';
import { registerAsk } from './routes/ask.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The HLS session service; index.ts calls its `start()` (empty the temp root, start the idle sweep) at server start. */
    hlsSessions: TranscodeSessionService;
    /** The picture-area pass; index.ts starts it at server start so files still pending (an upgrade, an interrupted pass) are measured without waiting for a scan. */
    pictureArea: PictureAreaService;
    /** The credits chapter pass; index.ts starts it at server start and each scan starts it again. */
    credits: CreditsService;
    /** Starts a metadata refresh for matched titles without extras, unless a metadata run is active; index.ts calls it once after listening. */
    startTitleExtrasBackfill: () => boolean;
  }
}

/** Startup options and collaborators a test can replace. */
export interface AppOverrides { askProviders?: RecommendationProvider[]; verifiedEditions?:boolean; sessions?: HlsSessionOpener; ffmpegAvailable?: () => Promise<boolean>; hlsSessions?: TranscodeSessionService; ffmpeg?: FfmpegLocator; findHandoff?: FindHandoff; localMaintenanceOnly?: boolean }

export function buildApp(db: Database.Database, appDataPath: string, port: number, overrides: AppOverrides = {}) {
  const app = Fastify({ ...requestLoggingOptions, trustProxy: false });
  registerRequestLogging(app);
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (!text.trim()) { done(null, {}); return; }
    try { done(null, JSON.parse(text)); } catch (error) { done(error as Error); }
  });
  const movies = new MovieRepository(db); const folders = new FolderRepository(db); const settings = new SettingRepository(db); const watches = new WatchStateRepository(db); const runs = new ScanRunRepository(db); const shelfRecords = new ShelfRepository(db); const shelfMovies = new ShelfMovieRepository(db); const mediaTracks = new MediaTrackRepository(db); runs.failAbandonedRuns();
  const movieExtras = new MovieExtrasRepository(db);
  const posters = new PosterCacheService(appDataPath);
  const metadata = new MetadataMatchService(movies, settings, posters, runs, movieExtras, (message) => app.log.warn(message));
  const ffmpeg = overrides.ffmpeg ?? new FfmpegLocator(); const locate = () => ffmpeg.locate();
  const pictureArea = new PictureAreaService(movies, locate, undefined, (message) => app.log.warn(message));
  const credits = new CreditsService(movies, undefined, (message) => app.log.warn(message));
  const mediaInfo = new MediaInfoService(movies, mediaTracks, new MediaProbeService()); const scanner = new ScanService(folders, movies, runs, settings, metadata, mediaInfo, pictureArea, credits); const scheduler = new SchedulerService(settings, scanner); const backups = new BackupService(new BackupRepository(db), appDataPath); const backupScheduler = new BackupScheduler(settings, backups, (message) => app.log.warn(message)); const pins = new AccessPinService(new AccessPinRepository(db), new AuthSessionRepository(db));
  const subtitleLibrary = new SubtitleLibraryService(new DownloadedSubtitleRepository(db), appDataPath, id => pins.streamQuery(id));
  const encoderSetting = () => settings.get().transcodeEncoder;
  const registries = new WeakMap<FfmpegBinary, EncoderRegistry>();
  const encodersFor = (binary: FfmpegBinary) => { let registry = registries.get(binary); if (!registry) { registry = new EncoderRegistry(binary); registries.set(binary, registry); } return registry; };
  const hlsSessions = overrides.hlsSessions ?? new TranscodeSessionService({ locate, encoders: encodersFor, encoderSetting, streamQuery: (id) => pins.streamQuery(id), log: (message) => app.log.info(message) });
  const planner = new PlaybackPlanner({ movies, tracks: mediaTracks, mediaInfo, sessions: overrides.sessions ?? hlsSessions, ffmpegAvailable: overrides.ffmpegAvailable ?? (async () => (await locate()) !== null) });
  const embeddedSubtitles = new EmbeddedSubtitleService(mediaTracks, locate, appDataPath);
  const autoSkip = new AutoSkipRepository(db); const creditsResolver = new CreditsResolver(movies, autoSkip);
  const playback = new PlaybackService(movies, (id) => pins.streamQuery(id), subtitleLibrary, undefined, planner, embeddedSubtitles, creditsResolver, process.env.OTTLIB_MARKERS==='1');
  const streams = new StreamService(playback);
  const playbackBusy = () => streams.active || hlsSessions.sessionCount()>0;
  const catalogFiles = new CatalogRepository(db);
  const profileLists = new ProfileListRepository(db);
  const projection = new CatalogProjection(catalogFiles, new CatalogTitleRepository(db), new CatalogSearchRepository(db), profileLists);
  const catalogEnabled = process.env.OTTLIB_CATALOG !== '0';
  const editions = overrides.verifiedEditions ?? process.env.OTTLIB_VERIFIED_EDITIONS === '1';
  const sameCut = (a:number,b:number) => catalogFiles.interchangeable(a,b);
  const preferences = new ProfilePreferenceRepository(db);
  const profileRecords = new ProfileRepository(db); const profilePins = new ProfilePinCheck(); const profileSessionRecords = new ProfileSessionRepository(db); const profileSessions = new ProfileSessionService(profileRecords, profileSessionRecords, profilePins);
  const policy = new HouseholdPolicy(new ProfilePolicyRepository(db),profileRecords,profileSessionRecords,movies);
  const library = new LibraryService(movies, shelfMovies, mediaTracks); const progressRecords = new PlaybackProgressRepository(db); const nextPlayback = new NextPlaybackService(movies, shelfMovies, progressRecords, watches, preferences,catalogFiles,projection,policy.restricted); const playHistory = new PlaybackHistoryService(new PlaybackHistoryRepository(db), progressRecords, undefined, policy.flags.history); const progress = new PlaybackProgressService(progressRecords, watches, nextPlayback, playHistory, new PlaybackGenerationRepository(db), catalogFiles); const shelves = new ShelfService(shelfRecords, shelfMovies, movies, library);
  const qbittorrent = new QbittorrentClient(() => settings.get()); const qbittorrentSearch = new QbittorrentSearch(qbittorrent); const qbittorrentTorrents = new QbittorrentTorrents(qbittorrent); const torrentSearch = new TorrentSearchService(qbittorrentSearch, movies, () => qbittorrent.isConfigured(), () => releasePreferences(settings.get())); const torrentHandoff = new TorrentHandoffService(qbittorrentTorrents, qbittorrent, settings); const torrentConnection = new TorrentConnectionService(qbittorrent, qbittorrentSearch); const torrentDownloads = new TorrentDownloadService(qbittorrentTorrents, settings);
  const findHandoff = overrides.findHandoff ?? new HashlarkLink(); const find = new FindHandoffService(findHandoff, () => settings.get());
  const appVersion = readAppVersion(); const latestRelease = new LatestRelease();
  const health = new HealthService(() => healthChecks({ appDataPath, folders: () => folders.list().map((folder) => folder.path), locateFfmpeg: locate, tmdbKey: () => settings.get().tmdbApiKey, testTmdbKey: checkTmdbKey, findMode: () => findMode(settings.get()), hashlarkAvailable: () => findHandoff.available(), testQbittorrent: () => torrentConnection.test(), backups, idsMissingExtras: () => movieExtras.idsMissingExtras(), update: { version: () => appVersion, enabled: () => settings.get().updateCheckEnabled, latestTag: () => latestRelease.tag() } }));
  registerAuthGuard(app, pins);
  registerMaintenanceGuard(app, overrides.localMaintenanceOnly ?? false);
  registerProfileContext(app, profileSessions);
  registerHouseholdGuard(app,policy);
  registerAuthRoutes(app, pins);
  registerHousehold(app,policy,playHistory,new RemoteRelay(policy,profileSessionRecords),new MediaMarkers(movies),
    new MarkerTrial(movies,locate,playbackBusy),overrides.localMaintenanceOnly ?? false);
  const catalog = new CatalogService(catalogFiles, new InstallationRepository(db), projection, preferences,
    profileLists, new SavedFilterRepository(db), new CatalogFeed(shelfRecords, shelfMovies), progress, catalogEnabled, editions, policy.allowed,profileId=>{
      const info=policy.features(profileId);
      if (pins.enabled()) info.features.accessPin=1;
      Object.assign(info.features, ask.config.features(profileId));
      return info;
    });
  const ask: AskModule = createAskModule(db, appDataPath, { profiles: profileRecords, sessions: profileSessions,
    policy, pins, preferences, catalog, playback, posters, settings, providers: overrides.askProviders });
  registerAsk(app, ask, overrides.localMaintenanceOnly ?? false);
  registerCatalogRoutes(app, catalog, new CatalogArtwork(catalogFiles, appDataPath, locate, playbackBusy, playback,
    new ArtworkAccess(new InstallationRepository(db), policy, pins, profileSessions)),
    overrides.localMaintenanceOnly ?? false, new CatalogIdentity(catalog, profileRecords, catalogFiles,
      new CatalogTitleRepository(db), new IdentityChangeRepository(db),profileLists,new DisplacedViewerStateRepository(db)), catalogEnabled);
  registerProfileRoutes(app, new ProfileService(profileRecords, profilePins, profileSessionRecords, id => {
    ask.runs.invalidate(id);
    ask.memory.deleted(id);
  }), profileSessions, new LocalResetService(profileRecords, pins), overrides.localMaintenanceOnly);
  registerLibraryRoutes(app, movies, progress, metadata, library, new LibraryDeletionService(movies, sameCut)); registerRecommendationRoutes(app, movies, new RecommendationService(movies, new RecommendationSignalRepository(db), () => settings.get())); registerPlaybackProgressRoutes(app, movies, progress); registerNextPlaybackRoutes(app, nextPlayback, progress, library); registerShelfRoutes(app, shelves); registerHideRoutes(app, new HideService(new HideRepository(db))); registerPlayRoutes(app, movies, playHistory); registerFolderRoutes(app, new FolderService(folders, movies)); registerSettingsRoutes(app, new SettingsService(settings, scheduler, backupScheduler));
  const collections = new CollectionService(movies, new CollectionRepository(db), posters, () => settings.get());
  registerCollectionRoutes(app, collections);
  const ownedTitles = new OwnedTitleRepository(db);
  registerSuggestionRoutes(app, movies, new SuggestionService(ownedTitles, new SuggestionCacheRepository(db), collections, posters, () => settings.get()),
    new UnownedTitleService(ownedTitles, new TitleDetailsCacheRepository(db), posters, () => settings.get()));
  registerScanRoutes(app, scanner, runs); registerStreamRoutes(app, streams, playback); registerPlaybackRoutes(app, playback, progress); registerEmbeddedSubtitleRoutes(app, playback, embeddedSubtitles);
  registerCreditsRoutes(app, new CreditsEditService(movies, autoSkip, creditsResolver));
  registerHlsRoutes(app, hlsSessions, new TranscodeInfoService(locate, encodersFor, encoderSetting));
  registerFrameRoutes(app, new FrameService(playback, movies, locate));
  registerTorrentRoutes(app, torrentSearch, torrentHandoff, torrentConnection, torrentDownloads, new UpgradeCandidateService(new MovieUpgradeRepository(db), () => settings.get()), () => findMode(settings.get()) === 'qbittorrent');
  registerFindRoutes(app, find);
  registerSubtitleRoutes(app, new SubtitleService(subtitleProviders(() => settings.get()), movies, settings, playback, subtitleLibrary));
  registerBackupRoutes(app, backups);
  registerHealthRoutes(app, health);
  app.get('/api/server-info', async () => new ServerInfoService(port, () => pins.enabled(), () => find.mode() === 'hashlark' ? 'hashlark' : null).get());
  registerMediaStatic(app, appDataPath);
  const clientDist = join(process.cwd(), 'packages', 'client', 'dist');
  if (existsSync(clientDist)) {
    app.register(fastifyStatic, { root: clientDist, prefix: '/' });
    app.setNotFoundHandler((request, reply) => request.raw.url?.startsWith('/api/') || request.raw.url?.startsWith('/media/') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html'));
  }
  scheduler.refresh(); backupScheduler.refresh(); void metadata.startMissingMediaTypeBackfill(); app.addHook('onClose', () => scheduler.stop()); app.addHook('onClose', () => backupScheduler.stop());
  app.addHook('onClose', () => hlsSessions.shutdown()); app.decorate('hlsSessions', hlsSessions); app.decorate('pictureArea', pictureArea); app.decorate('credits', credits);
  app.decorate('startTitleExtrasBackfill', () => startTitleExtrasBackfill({ hasMetadataProvider: () => createMetadataProviders(settings.get()).length > 0, idsMissingExtras: () => movieExtras.idsMissingExtras(), startSelectedRefresh: (ids) => metadata.startSelectedMetadataRefresh(ids), log: (message) => app.log.info(message) }));
  app.setErrorHandler((error, _request, reply) => error instanceof ProfileError ? sendProfileError(reply, error) : reply.code(400).send({ error: error instanceof Error ? error.message : 'Invalid request' }));
  return app;
}
