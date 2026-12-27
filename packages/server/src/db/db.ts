import { askMigration } from './migrations/033_ask.js';
import { titleDetailsMigration } from './migrations/032_title_details.js';
import { suggestionsMigration } from './migrations/031_suggestions.js';
import { ensureMovieIdWatermark } from './migrations/030_movie_id_watermark.js';
import { ensureCatalogSearch } from './migrations/029_catalog_search.js';
import { ensureHousehold } from './migrations/028_household.js';
import { ensureCatalog } from './migrations/027_catalog.js';
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION, backupFileName, backupsDir, pruneBackups, readSchemaVersion, vacuumInto, writeSchemaVersion } from './backupFile.js';
import { initialMigration } from './migrations/001_initial.js';
import { matchCandidatesMigration } from './migrations/002_match_candidates.js';
import { ensureCandidateMediaType } from './migrations/003_candidate_media_type.js';
import { ensureImdbId } from './migrations/004_imdb_id.js';
import { shelvesMigration } from './migrations/005_shelves.js';
import { ensureMediaProbeSchema } from './migrations/006_media_probe.js';
import { ensureScanTitlesAdded } from './migrations/007_scan_titles_added.js';
import { ensureRunKind } from './migrations/008_run_kind.js';
import { ensureMetadataDisplayFields } from './migrations/009_metadata_display.js';
import { ensureCandidateEpisode } from './migrations/010_candidate_episode.js';
import { ensureMetadataMediaType } from './migrations/011_metadata_media_type.js';
import { ensureEpisodeColumns } from './migrations/012_episode_columns.js';
import { playbackProgressMigration } from './migrations/013_playback_progress.js';
import { ensureTorrentSearchToggle } from './migrations/014_torrent_search_toggle.js';
import { accessPinMigration } from './migrations/015_access_pin.js';
import { ensurePlaybackCollection } from './migrations/016_playback_collection.js';
import { downloadedSubtitlesMigration } from './migrations/017_downloaded_subtitles.js';
import { recommendationSignalsMigration } from './migrations/018_recommendation_signals.js';
import { ensureProfiles } from './migrations/019_profiles.js';
import { ensureProfileScope } from './migrations/020_profile_scope.js';
import { ensureStreamSecretRotated } from './migrations/021_stream_secret_rotation.js';
import { ensurePictureArea } from './migrations/022_picture_area.js';
import { ensureCredits } from './migrations/023_credits.js';
import { ensureTitleExtras } from './migrations/024_title_extras.js';
import { ensureLibraryFileState } from './migrations/025_library_file_state.js';
import { playbackGenerationsMigration } from './migrations/026_playback_generations.js';

export interface CreateDatabaseOptions {
  /** Copy an existing library to `backups/pre-update-*.sqlite` before migrating it to a newer schema. Only the server start passes true. */
  backupBeforeMigrate?: boolean;
}

const KEEP_PRE_UPDATE_BACKUPS = 3;

function backupBeforeUpdate(db: Database.Database, appDataPath: string): void {
  const existing = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'movies'").get();
  if (!existing || readSchemaVersion(db) >= SCHEMA_VERSION) return;
  const dir = backupsDir(appDataPath);
  mkdirSync(dir, { recursive: true });
  vacuumInto(db, join(dir, backupFileName('pre-update')));
  pruneBackups(dir, 'pre-update', KEEP_PRE_UPDATE_BACKUPS);
}

export function createDatabase(appDataPath: string, options: CreateDatabaseOptions = {}): Database.Database {
  mkdirSync(appDataPath, { recursive: true });
  const db = new Database(join(appDataPath, 'library.sqlite'));
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  try {
    if (options.backupBeforeMigrate) backupBeforeUpdate(db, appDataPath);
    migrateThrough24(db);
    migrate25And26(db);
    ensureCatalog(db, appDataPath);
    ensureHousehold(db);
    ensureCatalogSearch(db);
    ensureMovieIdWatermark(db);
    db.exec(suggestionsMigration);
    db.exec(titleDetailsMigration);
    db.exec(askMigration);
    // A library already on a newer schema (opened after a downgrade) keeps its version.
    if (readSchemaVersion(db) < SCHEMA_VERSION) writeSchemaVersion(db, SCHEMA_VERSION);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function migrateThrough24(db: Database.Database) {
  db.exec(initialMigration);
  db.exec(matchCandidatesMigration);
  ensureCandidateMediaType(db);
  ensureImdbId(db);
  db.exec(shelvesMigration);
  ensureMediaProbeSchema(db);
  ensureScanTitlesAdded(db);
  ensureRunKind(db);
  ensureMetadataDisplayFields(db);
  ensureCandidateEpisode(db);
  ensureMetadataMediaType(db);
  ensureEpisodeColumns(db);
  db.exec(playbackProgressMigration);
  ensureTorrentSearchToggle(db);
  db.exec(accessPinMigration);
  ensurePlaybackCollection(db);
  db.exec(downloadedSubtitlesMigration);
  db.exec(recommendationSignalsMigration);
  ensureProfiles(db);
  ensureProfileScope(db);
  ensureStreamSecretRotated(db);
  ensurePictureArea(db);
  ensureCredits(db);
  ensureTitleExtras(db);
}

export function migrate25And26(db: Database.Database) {
  ensureLibraryFileState(db);
  db.exec(playbackGenerationsMigration);
}
