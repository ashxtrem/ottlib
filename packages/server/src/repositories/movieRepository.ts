import type Database from 'better-sqlite3';
import { formatResolution, type MatchCandidate, type MovieFilterOptions, type MediaInfo, type Movie, type MovieListItem, type MovieListPage } from '@ottlib/shared';
import { maxMediaProbeAttempts } from '../config/defaults.js';
import { displayMovieTitle } from '../library/filenameEpisode.js';
import { extrasOf, freshOf, libraryFirstAddedSql } from './movieExtrasMapping.js';

interface MovieRow {
  id: number; canonical_path: string; folder_path: string; raw_filename: string; parsed_title: string; parsed_year: number | null; metadata_title: string | null; metadata_year: number | null;
  title_override: string | null; overview: string | null; poster_file: string | null; backdrop_file: string | null;
  genres_json: string; cast_json: string; rating: number | null; runtime: number | null; metadata_status: Movie['metadataStatus'];
  metadata_source: string | null; imdb_id: string | null; missing: number; added_at: string; watched: number; resume_position_ms: number | null;
  metadata_media_type: 'movie' | 'tv' | null; season: number | null; episode: number | null; size: number; provider_id: string | null;
  media_probe_status: string; container_format: string | null; duration_ms: number | null; video_width: number | null; video_height: number | null;
  video_codec: string | null; video_profile: string | null; video_bit_rate: number | null; hdr_format: string | null;
  picture_x: number | null; picture_y: number | null; picture_width: number | null; picture_height: number | null; picture_status: PictureStatus;
  cast_members_json: string | null; logo_file: string | null; collection_id: number | null; collection_name: string | null; trailer_key: string | null; ratings_json: string | null;
  library_first_added_at: string | null;
}

/** Where the real picture sits inside the video frame, in source pixels. */
export interface PictureArea { x: number; y: number; width: number; height: number }
export type PictureStatus = 'pending' | 'done' | 'none' | 'failed';
/** A file waiting for picture-area detection; the frame fields are null until media info has been probed. */
export interface PicturePendingRow { id: number; path: string; size: number; mtimeMs: number; durationMs: number | null; frameWidth: number | null; frameHeight: number | null }

const profileScopedJoins = `(SELECT ? AS profile_id) viewer CROSS JOIN movies m
      LEFT JOIN movie_watch_state ws ON ws.movie_id = m.id AND ws.profile_id = viewer.profile_id
      LEFT JOIN playback_progress pp ON pp.movie_id = m.id AND pp.profile_id = viewer.profile_id`;

/** SELECT + FROM for list cards; its first `?` is the profile id. Callers append their own WHERE. */
export const movieSummarySelect = `SELECT m.id, m.raw_filename, m.parsed_title, m.parsed_year, m.metadata_title, m.metadata_year, m.title_override, m.poster_file, m.metadata_status, m.added_at,
      m.missing, m.metadata_media_type, m.imdb_id, m.metadata_source, m.provider_id, m.video_height, m.hdr_format, m.duration_ms, ${libraryFirstAddedSql}, COALESCE(ws.watched, 0) AS watched, pp.position_ms AS resume_position_ms FROM ${profileScopedJoins}`;

export interface MovieListItemRow {
  id: number; raw_filename: string; parsed_title: string; parsed_year: number | null; metadata_title: string | null; metadata_year: number | null; title_override: string | null; poster_file: string | null;
  metadata_status: Movie['metadataStatus']; watched: number; missing: number; added_at: string; video_height: number | null; hdr_format: string | null;
  resume_position_ms: number | null; duration_ms: number | null; metadata_media_type: string | null;
  imdb_id: string | null; metadata_source: string | null; provider_id: string | null; library_first_added_at: string | null;
}

/** Every episode of a show shares this key, so a client can treat the show as one hideable title. */
export function showKeyOf(row: { metadata_media_type: string | null; imdb_id: string | null; metadata_source: string | null; provider_id: string | null }): string | null {
  if (row.metadata_media_type !== 'tv') return null;
  if (row.imdb_id?.trim()) return `tv:imdb:${row.imdb_id.trim()}`;
  return row.metadata_source && row.provider_id ? `tv:${row.metadata_source}:${row.provider_id}` : null;
}

interface CreditsDbRow {
  id: number; credits_mark_ms: number | null; credits_chapter_ms: number | null; duration_ms: number | null;
  metadata_media_type: 'movie' | 'tv' | null; imdb_id: string | null; metadata_source: string | null; provider_id: string | null;
}
/** A title's own credits data: the mark, the chapter start (null until read or when there is none), and what series learning compares. */
export interface CreditsRow { id: number; markMs: number | null; chapterMs: number | null; durationMs: number | null; mediaType: 'movie' | 'tv' | null; showKey: string | null }

/** A probed file waiting for the chapter pass; size and mtime say which version of the file it was read from. */
export interface CreditsPendingRow { id: number; path: string; durationMs: number; size: number; mtimeMs: number }

/** Matched, available titles with just the fields recommendations compare. */
export interface RecommendationPoolRow {
  id: number; title: string; year: number | null; genres: string[]; cast: string[]; rating: number | null; mediaType: 'movie' | 'tv' | null;
  showKey: string | null; imdbId: string | null; provider: string | null; providerId: string | null; season: number | null; episode: number | null;
}

export interface ScannedMovie { folderId: number; path: string; filename: string; title: string; year: number | null; size: number; mtimeMs: number; seenAt: string; fileIdentity?: string | null }
export type ProbedMediaInfo = Omit<MediaInfo, 'tracks'>;
export interface PlaybackMovie { id: number; path: string; folderPath: string; filename: string; missing: boolean }
export interface LibraryFileRow {
  id: number; canonical_path: string; folder_path: string; enabled: number; missing: number;
  raw_filename: string; size: number; mtime_ms: number; file_identity: string | null;
  metadata_status: Movie['metadataStatus']; imdb_id: string | null; metadata_media_type: 'movie' | 'tv' | null;
  season: number | null; episode: number | null; metadata_source: string | null; provider_id: string | null;
}
export interface RelinkRow extends LibraryFileRow { relink_path: string; relink_folder_id: number; relink_folder_path: string }
const libraryFileSelect = `SELECT m.id, m.canonical_path, f.path AS folder_path, f.enabled, m.missing,
  m.raw_filename, m.size, m.mtime_ms, m.file_identity, m.metadata_status, m.imdb_id, m.metadata_media_type,
  m.season, m.episode, m.metadata_source, m.provider_id`;
export interface TorrentMovieMatch { id: number; missing: boolean }
export interface MetadataTarget { id: number; title: string; year: number | null; rawFilename: string; metadataSource: string | null; providerId: string | null; mediaType: 'movie' | 'tv' | null; imdbId: string | null }
export interface MovieListQuery { search?: string; watched?: boolean; availability?: 'available' | 'unavailable'; mediaType?: 'movie' | 'tv'; sort?: string; genre?: string; actor?: string; quality?: string; audioLanguage?: string; minRating?: number; needsReview?: boolean; collection?: number; cursor?: string; limit?: number }
/** A title the library owns in a collection; `providerId` is the provider's id for it (used to tell which collection parts are missing). */
export interface CollectionTitleRow { id: number; providerId: string | null; source: string | null }

type MovieSort = 'title' | 'year' | 'added' | 'quality';
type MovieListCursor =
  | { sort: 'title'; title: string; id: number }
  | { sort: 'year'; year: number | null; title: string; id: number }
  | { sort: 'added'; addedAt: string; id: number }
  | { sort: 'quality'; height: number | null; title: string; id: number };

export class MovieRepository {
  public constructor(private readonly db: Database.Database) {}

  trialEpisodes(id:number) {
    const rows=this.db.prepare(`SELECT min(b.id) AS id FROM movies a JOIN movies b ON
      a.metadata_source=b.metadata_source AND a.provider_id=b.provider_id AND a.season=b.season
      WHERE a.id=? AND a.metadata_media_type='tv' AND b.metadata_media_type='tv'
        AND a.metadata_status='matched' AND b.metadata_status='matched'
        AND b.missing=0 AND b.duration_ms>=600000 AND b.episode>0 AND b.season>0
        AND b.episode<>a.episode GROUP BY b.episode ORDER BY abs(b.episode-a.episode),b.episode LIMIT 2`)
      .all(id) as {id:number}[];
    return [id,...rows.map(r=>r.id)].map(movie=>this.libraryFile(movie));
  }

  minimumAge(id: number) {
    return this.db.prepare('SELECT minimum_age FROM movies WHERE id=?').pluck().get(id) as number|null|undefined;
  }

  classify(id: number, age:number|null) {
    return this.db.prepare('UPDATE movies SET minimum_age=? WHERE id=?').run(age,id).changes;
  }

  markerData(id: number) {
    return this.db.prepare(`SELECT marker_ranges AS ranges, duration_ms AS duration, marker_chapters AS chapters
      FROM movies WHERE id=? AND missing=0 AND media_probe_status='completed'`).get(id) as
      {ranges:string|null;duration:number|null;chapters:string|null}|undefined;
  }

  saveMarkers(id: number, ranges:string) {
    this.db.prepare('UPDATE movies SET marker_ranges=? WHERE id=?').run(ranges,id);
  }

  public list(profileId?: number, query: MovieListQuery = {}): Movie[] {
    const { clauses, values } = this.filters(query);
    const sort = this.sort(query.sort).orderBy;
    const rows = this.db.prepare(`${this.selectSql()} WHERE ${clauses.join(' AND ')} ORDER BY ${sort}`).all(profileId ?? 0, ...values) as MovieRow[];
    return rows.map(this.map);
  }

  /** Episodes come first within a show so the first of each show is its natural representative. */
  public listRecommendationPool(): RecommendationPoolRow[] {
    const rows = this.db.prepare(`SELECT id, COALESCE(title_override, metadata_title, parsed_title) AS title, COALESCE(metadata_year, parsed_year) AS year, genres_json, cast_json, rating,
      metadata_media_type, season, episode, imdb_id, metadata_source, provider_id FROM movies WHERE missing = 0 AND metadata_status = 'matched'
      ORDER BY season IS NULL, season, episode, id`).all() as Array<{ id: number; title: string; year: number | null; genres_json: string; cast_json: string; rating: number | null; metadata_media_type: 'movie' | 'tv' | null;
        season: number | null; episode: number | null; imdb_id: string | null; metadata_source: string | null; provider_id: string | null }>;
    return rows.map((row) => ({
      id: row.id, title: row.title, year: row.year, genres: JSON.parse(row.genres_json), cast: JSON.parse(row.cast_json), rating: row.rating, mediaType: row.metadata_media_type,
      showKey: showKeyOf(row), imdbId: row.imdb_id, provider: row.metadata_source, providerId: row.provider_id, season: row.season, episode: row.episode
    }));
  }

  /** List summaries for specific ids, in the order given; ids that do not exist are skipped. */
  public summariesByIds(ids: number[], profileId?: number): MovieListItem[] {
    if (!ids.length) return [];
    const rows = this.db.prepare(`${this.summarySelectSql()} WHERE m.id IN (${ids.map(() => '?').join(', ')})`).all(profileId ?? 0, ...ids) as MovieListItemRow[];
    const byId = new Map(rows.map((row) => [row.id, this.mapListItem(row)]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  public listSummaries(profileId: number | undefined, query: MovieListQuery = {}): MovieListPage {
    const sort = this.sort(query.sort); const cursor = this.decodeCursor(query.cursor, sort.name); const filters = this.filters(query); const clauses = [...filters.clauses]; const values = [...filters.values];
    if (cursor) this.addCursorClause(clauses, values, cursor);
    const limit = Math.min(Math.max(Math.floor(query.limit ?? 48), 1), 100);
    const rows = this.db.prepare(`${this.summarySelectSql()} WHERE ${clauses.join(' AND ')} ORDER BY ${sort.orderBy} LIMIT ?`).all(profileId ?? 0, ...values, limit + 1) as MovieListItemRow[];
    const items = rows.slice(0, limit).map(this.mapListItem);
    const total = (this.db.prepare(`SELECT COUNT(*) AS count FROM movies m LEFT JOIN movie_watch_state ws ON ws.movie_id = m.id AND ws.profile_id = ? WHERE ${filters.clauses.join(' AND ')}`).get(profileId ?? 0, ...filters.values) as { count: number }).count;
    return { items, nextCursor: rows.length > limit ? this.encodeCursor(sort.name, rows[limit - 1]) : null, total };
  }

  public listFilterOptions(): MovieFilterOptions {
    const rows = this.db.prepare("SELECT genres_json, cast_json FROM movies WHERE missing = 0 AND metadata_status = 'matched'").all() as Array<Pick<MovieRow, 'genres_json' | 'cast_json'>>;
    const mediaRows = this.db.prepare("SELECT video_height FROM movies WHERE missing = 0 AND media_probe_status = 'completed' AND video_height IS NOT NULL").all() as Array<Pick<MovieRow, 'video_height'>>;
    const trackRows = this.db.prepare(`SELECT DISTINCT mt.language FROM media_tracks mt
      JOIN movies m ON m.id = mt.movie_id WHERE m.missing = 0 AND mt.track_type = 'audio' AND mt.language IS NOT NULL`).all() as Array<{ language: string }>;
    const uniqueSorted = (values: Iterable<string>) => [...new Set([...values].map((value) => value.trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right));
    return {
      genres: uniqueSorted(rows.flatMap((row) => JSON.parse(row.genres_json) as string[])),
      actors: uniqueSorted(rows.flatMap((row) => JSON.parse(row.cast_json) as string[])),
      resolutions: uniqueSorted(mediaRows.flatMap((row) => formatResolution(row.video_height) ?? [])).sort((left, right) => this.resolutionRank(right) - this.resolutionRank(left)),
      audioLanguages: uniqueSorted(trackRows.map((row) => row.language)),
      collections: this.db.prepare(`SELECT collection_id AS id, MAX(collection_name) AS name, COUNT(*) AS count FROM movies
        WHERE missing = 0 AND collection_id IS NOT NULL GROUP BY collection_id HAVING COUNT(*) >= 2 ORDER BY MAX(collection_name) COLLATE NOCASE, collection_id`).all() as MovieFilterOptions['collections']
    };
  }

  /** Titles the library has in a collection, oldest first; copies marked missing are left out. */
  public listCollectionTitles(collectionId: number): CollectionTitleRow[] {
    const rows = this.db.prepare(`SELECT id, provider_id, metadata_source FROM movies WHERE collection_id = ? AND missing = 0
      ORDER BY COALESCE(metadata_year, parsed_year) IS NULL, COALESCE(metadata_year, parsed_year), COALESCE(title_override, metadata_title, parsed_title) COLLATE NOCASE, id`).all(collectionId) as Array<{ id: number; provider_id: string | null; metadata_source: string | null }>;
    return rows.map((row) => ({ id: row.id, providerId: row.provider_id, source: row.metadata_source }));
  }

  public get(id: number, profileId?: number): Movie | undefined {
    const row = this.db.prepare(`${this.selectSql()} WHERE m.id = ?`).get(profileId ?? 0, id) as MovieRow | undefined;
    return row ? this.map(row) : undefined;
  }

  public listByIds(ids: number[], profileId?: number): Movie[] {
    if (!ids.length) return [];
    const placeholders = ids.map(() => '?').join(', ');
    const rows = this.db.prepare(`${this.selectSql()} WHERE m.id IN (${placeholders})`).all(profileId ?? 0, ...ids) as MovieRow[];
    const byId = new Map(rows.map((row) => [row.id, this.map(row)]));
    return ids.flatMap((id) => {
      const movie = byId.get(id);
      return movie ? [movie] : [];
    });
  }

  public listContinueWatching(profileId: number, limit: number): MovieListItem[] {
    const rows = this.db.prepare(`${this.summarySelectSql()} WHERE pp.movie_id IS NOT NULL AND m.missing = 0 ORDER BY pp.updated_at DESC, m.id DESC LIMIT ?`).all(profileId, limit) as MovieListItemRow[];
    return rows.map(this.mapListItem);
  }

  public nextEpisodeId(id: number): number | undefined {
    const row = this.db.prepare(`SELECT n.id FROM movies c JOIN movies n ON
      n.metadata_media_type = 'tv' AND n.missing = 0 AND n.season > 0 AND n.episode > 0
      AND ((c.metadata_source IS NOT NULL AND c.provider_id IS NOT NULL AND n.metadata_source = c.metadata_source AND n.provider_id = c.provider_id)
        OR (c.imdb_id IS NOT NULL AND n.imdb_id = c.imdb_id))
      WHERE c.id = ? AND c.metadata_media_type = 'tv' AND c.season > 0 AND c.episode > 0
      AND (n.season > c.season OR (n.season = c.season AND n.episode > c.episode))
      ORDER BY n.season, n.episode, n.id LIMIT 1`).get(id) as { id: number } | undefined;
    return row?.id;
  }

  public hasAll(ids: number[]): boolean {
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return true;
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const row = this.db.prepare(`SELECT COUNT(*) AS count FROM movies WHERE id IN (${placeholders})`).get(...uniqueIds) as { count: number };
    return row.count === uniqueIds.length;
  }

  /** Removes the row; watch state, progress, tracks, candidates and shelf membership go with it (ON DELETE CASCADE). */
  public deleteMovie(id: number): void { this.db.prepare('DELETE FROM movies WHERE id = ?').run(id); }

  public playbackMovie(id: number): PlaybackMovie | undefined {
    const row = this.db.prepare('SELECT m.id, m.canonical_path, f.path AS folder_path, m.raw_filename, m.missing FROM movies m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?').get(id) as any;
    return row && { id: row.id, path: row.canonical_path, folderPath: row.folder_path, filename: row.raw_filename, missing: Boolean(row.missing) };
  }

  public findForTorrentMatch(title: string, year: number | null): TorrentMovieMatch | undefined {
    const sql = year === null
      ? `SELECT id, missing FROM movies WHERE LOWER(TRIM(COALESCE(title_override, metadata_title, parsed_title))) = LOWER(TRIM(?)) ORDER BY missing ASC, id ASC LIMIT 1`
      : `SELECT id, missing FROM movies WHERE LOWER(TRIM(COALESCE(title_override, metadata_title, parsed_title))) = LOWER(TRIM(?) ) AND COALESCE(metadata_year, parsed_year) = ? ORDER BY missing ASC, id ASC LIMIT 1`;
    const row = this.db.prepare(sql).get(...(year === null ? [title] : [title, year])) as TorrentMovieMatch | undefined;
    return row ? { ...row, missing: Boolean(row.missing) } : undefined;
  }

  public findDuplicateIds(id: number): number[] {
    const anchor = this.db.prepare(`SELECT imdb_id, metadata_media_type, season, episode,
      COALESCE(title_override, metadata_title, parsed_title) AS title, COALESCE(metadata_year, parsed_year) AS year
      FROM movies WHERE id = ?`).get(id) as { imdb_id: string | null; metadata_media_type: 'movie' | 'tv' | null; season: number | null; episode: number | null; title: string; year: number | null } | undefined;
    if (!anchor) return [];

    const yearClause = anchor.year === null ? ' AND COALESCE(metadata_year, parsed_year) IS NULL' : ' AND COALESCE(metadata_year, parsed_year) = ?';
    const rows = this.db.prepare(`SELECT id FROM movies WHERE missing = 0 AND id != ? AND (
      (imdb_id IS NOT NULL AND imdb_id <> '' AND imdb_id = ?)
      OR (metadata_source = (SELECT metadata_source FROM movies WHERE id = ?) AND provider_id = (SELECT provider_id FROM movies WHERE id = ?))
      OR (LOWER(TRIM(COALESCE(title_override, metadata_title, parsed_title))) = LOWER(TRIM(?))${yearClause})
    ) AND NOT (metadata_media_type IS 'tv' AND ? IS 'tv' AND season IS NOT NULL AND episode IS NOT NULL
      AND ? IS NOT NULL AND ? IS NOT NULL AND (season <> ? OR episode <> ?))
    ORDER BY id`).all(id, anchor.imdb_id, id, id, anchor.title, ...(anchor.year === null ? [] : [anchor.year]),
      anchor.metadata_media_type, anchor.season, anchor.episode, anchor.season, anchor.episode) as Array<{ id: number }>;
    return rows.map((row) => row.id);
  }

  public libraryFile(id: number): LibraryFileRow | undefined {
    return this.db.prepare(`${libraryFileSelect} FROM movies m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?`).get(id) as LibraryFileRow | undefined;
  }

  public filesByIdentity(identity: string): LibraryFileRow[] {
    return this.db.prepare(`${libraryFileSelect} FROM movies m JOIN folders f ON f.id = m.folder_id WHERE m.file_identity = ? LIMIT 2`).all(identity) as LibraryFileRow[];
  }

  public hasPath(path: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM movies WHERE canonical_path = ?').get(path));
  }

  public proposeRelink(original: LibraryFileRow, folderId: number, path: string): boolean {
    return this.db.prepare(`UPDATE movies SET relink_path = ?, relink_folder_id = ?
      WHERE id = ? AND canonical_path = ? AND file_identity = ? AND size = ? AND mtime_ms = ?
      AND NOT EXISTS (SELECT 1 FROM movies WHERE canonical_path = ?)
      AND EXISTS (SELECT 1 FROM folders WHERE id = ? AND enabled = 1)`)
      .run(path, folderId, original.id, original.canonical_path, original.file_identity, original.size, original.mtime_ms, path, folderId).changes > 0;
  }

  public pendingRelink(id: number): RelinkRow | undefined {
    return this.db.prepare(`${libraryFileSelect}, m.relink_path, m.relink_folder_id, dest.path AS relink_folder_path
      FROM movies m JOIN folders f ON f.id = m.folder_id JOIN folders dest ON dest.id = m.relink_folder_id
      WHERE m.id = ? AND m.missing = 1 AND dest.enabled = 1`).get(id) as RelinkRow | undefined;
  }

  public confirmRelink(original: RelinkRow, name: string, title: string, year: number | null): boolean {
    return this.db.prepare(`UPDATE movies SET canonical_path = relink_path, folder_id = relink_folder_id,
      raw_filename = ?, parsed_title = ?, parsed_year = ?, missing = 0, last_seen_at = ?,
      media_probe_status = CASE WHEN media_probe_status = 'completed' THEN 'pending' ELSE media_probe_status END,
      relink_path = NULL, relink_folder_id = NULL
      WHERE id = ? AND missing = 1 AND relink_path = ? AND relink_folder_id = ?
        AND canonical_path = ? AND file_identity = ? AND size = ? AND mtime_ms = ?
        AND NOT EXISTS (SELECT 1 FROM movies WHERE canonical_path = ?)
        AND EXISTS (SELECT 1 FROM folders WHERE id = ? AND enabled = 1)`)
      .run(name, title, year, new Date().toISOString(), original.id, original.relink_path, original.relink_folder_id,
        original.canonical_path, original.file_identity, original.size, original.mtime_ms, original.relink_path, original.relink_folder_id).changes > 0;
  }

  public unresolvedProbeCount(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS count FROM movies WHERE missing = 0 AND media_probe_status = 'failed'`).get() as { count: number };
    return row.count;
  }

  public metadataTarget(id: number): MetadataTarget | undefined {
    const row = this.db.prepare('SELECT id, COALESCE(title_override, parsed_title) AS title, parsed_year, raw_filename, metadata_source, provider_id, metadata_media_type, imdb_id FROM movies WHERE id = ?').get(id) as any;
    return row && { id: row.id, title: row.title, year: row.parsed_year, rawFilename: row.raw_filename, metadataSource: row.metadata_source, providerId: row.provider_id, mediaType: row.metadata_media_type, imdbId: row.imdb_id };
  }

  public listSuggestedMetadataTargets(): MetadataTarget[] {
    const rows = this.db.prepare("SELECT id, COALESCE(title_override, parsed_title) AS title, parsed_year, raw_filename, metadata_source, provider_id, metadata_media_type, imdb_id FROM movies WHERE metadata_status = 'suggested'").all() as any[];
    return rows.map((row) => ({ id: row.id, title: row.title, year: row.parsed_year, rawFilename: row.raw_filename, metadataSource: row.metadata_source, providerId: row.provider_id, mediaType: row.metadata_media_type, imdbId: row.imdb_id }));
  }

  public countSuggestedMetadataTargets(): number {
    return (this.db.prepare("SELECT COUNT(*) AS count FROM movies WHERE metadata_status = 'suggested'").get() as { count: number }).count;
  }

  public listMetadataRefreshTargets(ids?: number[]): MetadataTarget[] {
    const idClause = ids?.length ? ` AND id IN (${ids.map(() => '?').join(', ')})` : '';
    const rows = this.db.prepare(`SELECT id, COALESCE(title_override, parsed_title) AS title, parsed_year, raw_filename, metadata_source, provider_id, metadata_media_type, imdb_id FROM movies WHERE missing = 0${idClause}`).all(...(ids ?? [])) as any[];
    return rows.map((row) => ({ id: row.id, title: row.title, year: row.parsed_year, rawFilename: row.raw_filename, metadataSource: row.metadata_source, providerId: row.provider_id, mediaType: row.metadata_media_type, imdbId: row.imdb_id }));
  }

  public listMatchedWithoutMediaType(): MetadataTarget[] {
    const rows = this.db.prepare(`SELECT id, COALESCE(title_override, parsed_title) AS title, parsed_year, raw_filename, metadata_source, provider_id, metadata_media_type, imdb_id FROM movies
      WHERE missing = 0 AND metadata_status = 'matched' AND metadata_media_type IS NULL
      AND (imdb_id IS NOT NULL OR (metadata_source IS NOT NULL AND provider_id IS NOT NULL))`).all() as any[];
    return rows.map((row) => ({ id: row.id, title: row.title, year: row.parsed_year, rawFilename: row.raw_filename, metadataSource: row.metadata_source, providerId: row.provider_id, mediaType: row.metadata_media_type, imdbId: row.imdb_id }));
  }

  public setMetadataMediaType(id: number, mediaType: 'movie' | 'tv'): void {
    this.db.prepare('UPDATE movies SET metadata_media_type = ? WHERE id = ?').run(mediaType, id);
  }

  public upsertScanned(movie: ScannedMovie): { id: number; inserted: boolean; needsMatch: boolean; needsProbe: boolean } {
    return this.db.transaction(() => {
      const existing = this.db.prepare('SELECT id, size, mtime_ms, file_identity, metadata_status, media_probe_status, media_probe_failures FROM movies WHERE canonical_path = ?').get(movie.path) as any;
      const identity = movie.fileIdentity ?? null;
      const changed = !existing || existing.size !== movie.size || Math.abs(existing.mtime_ms - movie.mtimeMs) > 0.001
        || (Boolean(existing.file_identity) && existing.file_identity !== identity);
      this.db.prepare(`INSERT INTO movies (id, folder_id, canonical_path, raw_filename, parsed_title, parsed_year, size, mtime_ms, last_seen_at, metadata_status, missing, file_identity)
        VALUES (COALESCE(@existingId, (SELECT highest_movie_id + 1 FROM installation_state)), @folderId, @path, @filename, @title, @year, @size, @mtimeMs, @seenAt, 'pending', 0, @identity)
        ON CONFLICT(canonical_path) DO UPDATE SET folder_id = excluded.folder_id, raw_filename = excluded.raw_filename,
        parsed_title = excluded.parsed_title, parsed_year = excluded.parsed_year,
        size = excluded.size, mtime_ms = excluded.mtime_ms, file_identity = excluded.file_identity,
        last_seen_at = excluded.last_seen_at, missing = 0, relink_path = NULL, relink_folder_id = NULL,
        media_probe_status = CASE WHEN @changed THEN 'pending' ELSE movies.media_probe_status END,
        media_probe_failures = CASE WHEN @changed THEN 0 ELSE movies.media_probe_failures END,
        picture_status = CASE WHEN @changed THEN 'pending' ELSE movies.picture_status END,
        picture_x = CASE WHEN @changed THEN NULL ELSE movies.picture_x END,
        picture_y = CASE WHEN @changed THEN NULL ELSE movies.picture_y END,
        picture_width = CASE WHEN @changed THEN NULL ELSE movies.picture_width END,
        picture_height = CASE WHEN @changed THEN NULL ELSE movies.picture_height END,
        credits_status = CASE WHEN @changed THEN 'pending' ELSE movies.credits_status END,
        credits_chapter_ms = CASE WHEN @changed THEN NULL ELSE movies.credits_chapter_ms END`).run({ ...movie, existingId: existing?.id ?? null, identity, changed: Number(changed) });
      const row = this.db.prepare('SELECT id FROM movies WHERE canonical_path = ?').get(movie.path) as { id: number };
      if (existing && changed) this.resetForRematch(row.id);
      return {
        id: row.id, inserted: !existing, needsMatch: changed || existing?.metadata_status === 'error' || existing?.metadata_status === 'pending',
        needsProbe: changed || (existing.media_probe_status !== 'completed' && existing.media_probe_failures < maxMediaProbeAttempts)
      };
    })();
  }

  public probeRevision(id: number, path: string): string | undefined {
    const row = this.db.prepare(`SELECT size, mtime_ms, file_identity FROM movies
      WHERE id = ? AND canonical_path = ? AND missing = 0 AND media_probe_failures < ?`).get(id, path, maxMediaProbeAttempts);
    return row ? JSON.stringify(row) : undefined;
  }

  /** Resets the probe. duration_ms stays until the next probe writes it (or it fails), so applyMediaInfo can see whether the duration changed. */
  public clearMediaInfo(id: number): void {
    this.db.prepare(`UPDATE movies SET media_probe_status = 'pending', media_probe_error = NULL, media_probed_at = NULL,
      container_format = NULL, video_width = NULL, video_height = NULL, video_codec = NULL,
      video_profile = NULL, video_bit_rate = NULL, hdr_format = NULL,
      picture_status = 'pending', picture_x = NULL, picture_y = NULL, picture_width = NULL, picture_height = NULL WHERE id = ?`).run(id);
  }

  /** Available files whose picture area has not been measured yet, by id after `afterId` (a cursor, so skipped rows are not refetched). */
  public listPicturePending(limit: number, afterId = 0): PicturePendingRow[] {
    const rows = this.db.prepare(`SELECT id, canonical_path, size, mtime_ms, media_probe_status, duration_ms, video_width, video_height FROM movies
      WHERE picture_status = 'pending' AND missing = 0 AND canonical_path <> '' AND id > ? ORDER BY id LIMIT ?`).all(afterId, limit) as Array<Pick<MovieRow, 'id' | 'canonical_path' | 'size' | 'media_probe_status' | 'duration_ms' | 'video_width' | 'video_height'> & { mtime_ms: number }>;
    return rows.map((row) => ({
      id: row.id, path: row.canonical_path, size: row.size, mtimeMs: row.mtime_ms,
      durationMs: row.media_probe_status === 'completed' ? row.duration_ms : null,
      frameWidth: row.media_probe_status === 'completed' ? row.video_width : null,
      frameHeight: row.media_probe_status === 'completed' ? row.video_height : null
    }));
  }

  /** With `expected` (the size and mtime the measurement was taken from) the result is dropped if the file changed or the row was reset meanwhile. */
  public applyPictureArea(id: number, area: PictureArea | null, status: PictureStatus, expected?: { size: number; mtimeMs: number }): void {
    const values = [area?.x ?? null, area?.y ?? null, area?.width ?? null, area?.height ?? null, status, id];
    if (!expected) {
      this.db.prepare('UPDATE movies SET picture_x = ?, picture_y = ?, picture_width = ?, picture_height = ?, picture_status = ? WHERE id = ?').run(...values);
      return;
    }
    this.db.prepare(`UPDATE movies SET picture_x = ?, picture_y = ?, picture_width = ?, picture_height = ?, picture_status = ?
      WHERE id = ? AND size = ? AND mtime_ms = ? AND picture_status = 'pending'`).run(...values, expected.size, expected.mtimeMs);
  }

  /** The measured picture rectangle in source pixels, or null unless detection finished with bars found. */
  public getPictureArea(id: number): PictureArea | null {
    const row = this.db.prepare('SELECT picture_x, picture_y, picture_width, picture_height, picture_status FROM movies WHERE id = ?').get(id) as
      Pick<MovieRow, 'picture_x' | 'picture_y' | 'picture_width' | 'picture_height' | 'picture_status'> | undefined;
    if (row?.picture_status !== 'done' || row.picture_x === null || row.picture_y === null || row.picture_width === null || row.picture_height === null) return null;
    return { x: row.picture_x, y: row.picture_y, width: row.picture_width, height: row.picture_height };
  }

  /** Probed, available files whose chapters have not been read yet, by id after `afterId` (a cursor, so rows left pending are not refetched). */
  public pendingCredits(limit: number, afterId = 0, includeMarkers=false): CreditsPendingRow[] {
    const rows = this.db.prepare(`SELECT id, canonical_path, duration_ms, size, mtime_ms FROM movies
      WHERE (credits_status = 'pending' OR (?=1 AND marker_chapters IS NULL)) AND missing = 0 AND canonical_path <> '' AND media_probe_status = 'completed' AND duration_ms > 0 AND id > ? ORDER BY id LIMIT ?`)
      .all(Number(includeMarkers),afterId, limit) as Array<{ id: number; canonical_path: string; duration_ms: number; size: number; mtime_ms: number }>;
    return rows.map((row) => ({ id: row.id, path: row.canonical_path, durationMs: row.duration_ms, size: row.size, mtimeMs: row.mtime_ms }));
  }

  applyChapterRanges(row:CreditsPendingRow,credits:number|null,ranges:string) {
    this.db.prepare(`UPDATE movies SET marker_chapters=?,credits_chapter_ms=?,credits_status='done'
      WHERE id=? AND size=? AND mtime_ms=? AND duration_ms=? AND (credits_status='pending' OR marker_chapters IS NULL)`)
      .run(ranges,credits,row.id,row.size,row.mtimeMs,row.durationMs);
  }

  /** Stores the chapter pass's answer (null: no credit chapter) and marks the file as read. With `expected`, dropped if the file changed or was reset meanwhile. */
  public applyCreditsChapter(id: number, ms: number | null, expected?: { size: number; mtimeMs: number; durationMs: number }): void {
    if (!expected) {
      this.db.prepare("UPDATE movies SET credits_chapter_ms = ?, credits_status = 'done' WHERE id = ?").run(ms, id);
      return;
    }
    this.db.prepare("UPDATE movies SET credits_chapter_ms = ?, credits_status = 'done' WHERE id = ? AND size = ? AND mtime_ms = ? AND duration_ms = ? AND credits_status = 'pending'")
      .run(ms, id, expected.size, expected.mtimeMs, expected.durationMs);
  }

  /** Sets or clears (null) the user's "credits start here" mark. */
  public setCreditsMark(id: number, ms: number | null): void {
    this.db.prepare('UPDATE movies SET credits_mark_ms = ? WHERE id = ?').run(ms, id);
  }

  /** What the credits resolver needs about one title; undefined when the title does not exist. */
  public getCredits(id: number): CreditsRow | undefined {
    const row = this.db.prepare(`SELECT id, credits_mark_ms, credits_chapter_ms, duration_ms, metadata_media_type, imdb_id, metadata_source, provider_id
      FROM movies WHERE id = ?`).get(id) as CreditsDbRow | undefined;
    return row && this.mapCredits(row);
  }

  /** Episodes of a show with a known duration and credits from a mark or a chapter (the only ones series learning trusts). */
  public creditsOfShow(showKey: string): CreditsRow[] {
    const rows = this.db.prepare(`SELECT id, credits_mark_ms, credits_chapter_ms, duration_ms, metadata_media_type, imdb_id, metadata_source, provider_id
      FROM movies WHERE metadata_media_type = 'tv' AND media_probe_status = 'completed' AND duration_ms IS NOT NULL AND (credits_mark_ms IS NOT NULL OR credits_chapter_ms IS NOT NULL)
      AND CASE WHEN TRIM(COALESCE(imdb_id, '')) <> '' THEN 'tv:imdb:' || TRIM(imdb_id) ELSE 'tv:' || metadata_source || ':' || provider_id END = ? ORDER BY id`).all(showKey) as CreditsDbRow[];
    return rows.filter((row) => showKeyOf(row) === showKey).map((row) => this.mapCredits(row)); // the JS filter guards the SQL match's edge cases
  }

  private mapCredits(row: CreditsDbRow): CreditsRow {
    return { id: row.id, markMs: row.credits_mark_ms, chapterMs: row.credits_chapter_ms, durationMs: row.duration_ms, mediaType: row.metadata_media_type, showKey: showKeyOf(row) };
  }

  public applyMediaInfo(id: number, mediaInfo: ProbedMediaInfo): void {
    this.db.prepare(`UPDATE movies SET media_probe_status = 'completed', media_probe_error = NULL, media_probed_at = CURRENT_TIMESTAMP,
      credits_status = CASE WHEN duration_ms IS NOT NULL AND duration_ms IS NOT @durationMs THEN 'pending' ELSE credits_status END,
      credits_chapter_ms = CASE WHEN duration_ms IS NOT NULL AND duration_ms IS NOT @durationMs THEN NULL ELSE credits_chapter_ms END,
      container_format = @container, duration_ms = @durationMs, video_width = @width, video_height = @height,
      video_codec = @videoCodec, video_profile = @videoProfile, video_bit_rate = @videoBitRate, hdr_format = @hdrFormat WHERE id = @id`).run({ ...mediaInfo, id });
  }

  public markMediaProbeFailed(id: number, error: string): void {
    this.db.prepare("UPDATE movies SET media_probe_status = 'failed', media_probe_failures = media_probe_failures + 1, media_probe_error = ?, media_probed_at = CURRENT_TIMESTAMP, duration_ms = NULL WHERE id = ?").run(error.slice(0, 500), id);
  }

  public markMissingNotSeen(folderId: number, seenAt: string): void {
    this.db.prepare('UPDATE movies SET missing = 1 WHERE folder_id = ? AND last_seen_at < ?').run(folderId, seenAt);
  }

  public markFolderMissing(folderId: number): void { this.db.prepare('UPDATE movies SET missing = 1 WHERE folder_id = ?').run(folderId); }

  public updateTitleOverride(id: number, titleOverride: string | null): void {
    this.db.prepare('UPDATE movies SET title_override = ? WHERE id = ?').run(titleOverride, id);
  }

  public resetForRematch(id: number): void {
    this.db.transaction(() => {
      this.clearAutomaticMetadata(id, 'pending');
      this.clearCandidates(id);
    })();
  }

  public saveCandidates(movieId: number, candidates: Array<{ provider: string; providerId: string; title: string; year: number | null; score: number; mediaType: 'movie' | 'tv'; season?: number; episode?: number }>): void {
    const insert = this.db.transaction((rows: typeof candidates) => {
      this.db.prepare('DELETE FROM movie_match_candidates WHERE movie_id = ?').run(movieId);
      const stmt = this.db.prepare('INSERT INTO movie_match_candidates (movie_id, provider, provider_id, title, year, score, media_type, season, episode, rank) VALUES (@movieId, @provider, @providerId, @title, @year, @score, @mediaType, @season, @episode, @rank)');
      rows.forEach((row, index) => stmt.run({ ...row, season: row.season ?? null, episode: row.episode ?? null, movieId, rank: index }));
      const topMatch = rows[0];
      this.db.prepare(`UPDATE movies SET
        metadata_title = CASE WHEN provider_id IS NOT NULL THEN metadata_title ELSE ? END,
        metadata_year = CASE WHEN provider_id IS NOT NULL THEN metadata_year ELSE ? END,
        metadata_status = 'suggested', metadata_error = NULL WHERE id = ?`).run(topMatch.title, topMatch.year, movieId);
    });
    insert(candidates);
  }

  public getCandidates(movieId: number): MatchCandidate[] {
    const rows = this.db.prepare('SELECT id, provider, provider_id AS providerId, title, year, score, media_type AS mediaType, season, episode FROM movie_match_candidates WHERE movie_id = ? ORDER BY rank').all(movieId) as MatchCandidate[];
    return rows.map((row) => ({ ...row, season: row.season ?? undefined, episode: row.episode ?? undefined }));
  }

  public getCandidate(movieId: number, candidateId: number): { provider: string; providerId: string; mediaType: 'movie' | 'tv'; season?: number; episode?: number } | undefined {
    const row = this.db.prepare('SELECT provider, provider_id AS providerId, media_type AS mediaType, season, episode FROM movie_match_candidates WHERE movie_id = ? AND id = ?').get(movieId, candidateId) as any;
    return row && { ...row, season: row.season ?? undefined, episode: row.episode ?? undefined };
  }

  public clearCandidates(movieId: number): void {
    this.db.prepare('DELETE FROM movie_match_candidates WHERE movie_id = ?').run(movieId);
  }

  public dismissCandidates(movieId: number): void {
    const dismiss = this.db.transaction(() => {
      this.db.prepare(`UPDATE movies SET
        metadata_status = CASE WHEN provider_id IS NOT NULL THEN 'matched' ELSE 'unmatched' END,
        metadata_title = CASE WHEN provider_id IS NOT NULL THEN metadata_title ELSE NULL END,
        metadata_year = CASE WHEN provider_id IS NOT NULL THEN metadata_year ELSE NULL END,
        metadata_error = NULL WHERE id = ?`).run(movieId);
      this.clearCandidates(movieId);
    });
    dismiss();
  }

  public applyMetadata(id: number, metadata: { source: string; providerId: string; mediaType?: 'movie' | 'tv'; season?: number | null; episode?: number | null; title: string; year: number | null; overview: string | null; posterFile: string | null; backdropFile: string | null; genres: string[]; cast: string[]; rating: number | null; runtime: number | null; imdbId: string | null }): void {
    const apply = this.db.transaction((values: Omit<typeof metadata, 'mediaType'> & { mediaType: 'movie' | 'tv' | null; id: number }) => {
      this.db.prepare(`UPDATE movies SET metadata_status = 'matched', metadata_source = @source, provider_id = @providerId,
      metadata_media_type = COALESCE(@mediaType, metadata_media_type), season = @season, episode = @episode, metadata_title = @title, metadata_year = @year, overview = @overview, poster_file = @posterFile, backdrop_file = @backdropFile,
      genres_json = @genres, cast_json = @cast, rating = @rating, runtime = @runtime, imdb_id = @imdbId, matched_at = CURRENT_TIMESTAMP, metadata_error = NULL WHERE id = @id`).run({ ...values, genres: JSON.stringify(values.genres), cast: JSON.stringify(values.cast) });
      this.db.prepare('DELETE FROM movie_match_candidates WHERE movie_id = ?').run(values.id);
    });
    apply({ ...metadata, mediaType: metadata.mediaType ?? null, season: metadata.season ?? null, episode: metadata.episode ?? null, id });
  }

  public markUnmatched(id: number, error: string | null = null): void {
    this.db.transaction(() => {
      if (error) this.db.prepare("UPDATE movies SET metadata_status = 'error', metadata_error = ? WHERE id = ?").run(error, id);
      else this.clearAutomaticMetadata(id, 'unmatched');
      this.clearCandidates(id);
    })();
  }

  private clearAutomaticMetadata(id: number, status: 'pending' | 'unmatched'): void {
    this.db.prepare(`UPDATE movies SET metadata_status = ?, metadata_error = NULL,
      metadata_title = NULL, metadata_year = NULL, metadata_source = NULL, provider_id = NULL,
      imdb_id = NULL, metadata_media_type = NULL, season = NULL, episode = NULL, matched_at = NULL,
      overview = NULL, poster_file = NULL, backdrop_file = NULL, genres_json = '[]', cast_json = '[]',
      rating = NULL, runtime = NULL WHERE id = ?`).run(status, id);
  }

  private selectSql(): string {
    return `SELECT m.*, f.path AS folder_path, ${libraryFirstAddedSql}, COALESCE(ws.watched, 0) AS watched, pp.position_ms AS resume_position_ms FROM ${this.profileScopedJoins()}
      JOIN folders f ON f.id = m.folder_id`;
  }

  private summarySelectSql(): string { return movieSummarySelect; }

  /** Binds the profile id once (first `?`) and exposes it to both per-profile joins. */
  private profileScopedJoins(): string { return profileScopedJoins; }

  private filters(query: MovieListQuery): { clauses: string[]; values: unknown[] } {
    const clauses = ['1 = 1']; const values: unknown[] = [];
    if (query.availability) { clauses.push('m.missing = ?'); values.push(Number(query.availability === 'unavailable')); }
    if (query.mediaType) { clauses.push('m.metadata_media_type = ?'); values.push(query.mediaType); }
    if (query.search?.trim()) {
      const search = query.search.trim().toLowerCase(); const imdbId = search.match(/tt\d{5,}/)?.[0] ?? search;
      clauses.push('(LOWER(COALESCE(m.title_override, m.metadata_title, m.parsed_title)) LIKE ? OR LOWER(m.imdb_id) LIKE ?)'); values.push(`%${search}%`, `%${imdbId}%`);
    }
    if (query.watched !== undefined) { clauses.push('COALESCE(ws.watched, 0) = ?'); values.push(Number(query.watched)); }
    if (query.genre) { clauses.push('EXISTS (SELECT 1 FROM json_each(m.genres_json) WHERE LOWER(value) LIKE ?)'); values.push(`%${query.genre.toLowerCase()}%`); }
    if (query.actor) { clauses.push('EXISTS (SELECT 1 FROM json_each(m.cast_json) WHERE LOWER(value) LIKE ?)'); values.push(`%${query.actor.toLowerCase()}%`); }
    if (query.quality?.trim()) this.addQualityClause(clauses, values, query.quality.trim());
    if (query.audioLanguage?.trim()) { clauses.push("EXISTS (SELECT 1 FROM media_tracks mt WHERE mt.movie_id = m.id AND mt.track_type = 'audio' AND LOWER(COALESCE(mt.language, '')) = ?)"); values.push(query.audioLanguage.trim().toLowerCase()); }
    if (query.minRating !== undefined) { clauses.push('m.rating >= ?'); values.push(query.minRating); }
    if (query.needsReview) clauses.push("m.metadata_status = 'suggested'");
    if (query.collection !== undefined) { clauses.push('m.collection_id = ?'); values.push(query.collection); }
    return { clauses, values };
  }

  private sort(value: string | undefined): { name: MovieSort; orderBy: string } {
    if (value === 'year') return { name: 'year', orderBy: 'COALESCE(m.metadata_year, m.parsed_year) DESC, COALESCE(m.title_override, m.metadata_title, m.parsed_title) COLLATE NOCASE ASC, m.id ASC' };
    if (value === 'added') return { name: 'added', orderBy: 'm.added_at DESC, m.id DESC' };
    if (value === 'quality') return { name: 'quality', orderBy: 'm.video_height DESC, COALESCE(m.title_override, m.metadata_title, m.parsed_title) COLLATE NOCASE ASC, m.id ASC' };
    return { name: 'title', orderBy: 'COALESCE(m.title_override, m.metadata_title, m.parsed_title) COLLATE NOCASE ASC, m.id ASC' };
  }

  private addQualityClause(clauses: string[], values: unknown[], quality: string): void {
    const minimumHeight = quality === '4K' ? 2160 : quality === '1440p' ? 1440 : quality === '1080p' ? 1080 : quality === '720p' ? 720 : undefined;
    if (minimumHeight !== undefined) {
      const maximumHeight = quality === '4K' ? undefined : quality === '1440p' ? 2160 : quality === '1080p' ? 1440 : 1080;
      clauses.push(maximumHeight === undefined ? 'm.video_height >= ?' : 'm.video_height >= ? AND m.video_height < ?'); values.push(minimumHeight, ...(maximumHeight === undefined ? [] : [maximumHeight]));
      return;
    }
    const exactHeight = /^([1-9]\d{0,4})p$/.exec(quality)?.[1];
    if (exactHeight) { clauses.push('m.video_height = ?'); values.push(Number(exactHeight)); return; }
    clauses.push('1 = 0');
  }

  private resolutionRank(value: string): number {
    if (value === '4K') return 2160;
    return Number.parseInt(value, 10) || 0;
  }

  private addCursorClause(clauses: string[], values: unknown[], cursor: MovieListCursor): void {
    const title = 'COALESCE(m.title_override, m.metadata_title, m.parsed_title)';
    const year = 'COALESCE(m.metadata_year, m.parsed_year)';
    if (cursor.sort === 'title') {
      clauses.push(`(${title} COLLATE NOCASE > ? COLLATE NOCASE OR (${title} COLLATE NOCASE = ? COLLATE NOCASE AND m.id > ?))`);
      values.push(cursor.title, cursor.title, cursor.id); return;
    }
    if (cursor.sort === 'added') {
      clauses.push('(m.added_at < ? OR (m.added_at = ? AND m.id < ?))'); values.push(cursor.addedAt, cursor.addedAt, cursor.id); return;
    }
    if (cursor.sort === 'quality') {
      if (cursor.height === null) {
        clauses.push(`m.video_height IS NULL AND (${title} COLLATE NOCASE > ? COLLATE NOCASE OR (${title} COLLATE NOCASE = ? COLLATE NOCASE AND m.id > ?))`);
        values.push(cursor.title, cursor.title, cursor.id); return;
      }
      clauses.push(`(m.video_height IS NULL OR m.video_height < ? OR (m.video_height = ? AND (${title} COLLATE NOCASE > ? COLLATE NOCASE OR (${title} COLLATE NOCASE = ? COLLATE NOCASE AND m.id > ?))))`);
      values.push(cursor.height, cursor.height, cursor.title, cursor.title, cursor.id); return;
    }
    if (cursor.year === null) {
      clauses.push(`${year} IS NULL AND (${title} COLLATE NOCASE > ? COLLATE NOCASE OR (${title} COLLATE NOCASE = ? COLLATE NOCASE AND m.id > ?))`);
      values.push(cursor.title, cursor.title, cursor.id); return;
    }
    clauses.push(`(${year} IS NULL OR ${year} < ? OR (${year} = ? AND (${title} COLLATE NOCASE > ? COLLATE NOCASE OR (${title} COLLATE NOCASE = ? COLLATE NOCASE AND m.id > ?))))`);
    values.push(cursor.year, cursor.year, cursor.title, cursor.title, cursor.id);
  }

  private decodeCursor(value: string | undefined, sort: MovieSort): MovieListCursor | undefined {
    if (!value) return undefined;
    try {
      const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as MovieListCursor;
      if (cursor.sort !== sort || !Number.isInteger(cursor.id)) throw new Error();
      if (cursor.sort === 'title' && typeof cursor.title === 'string') return cursor;
      if (cursor.sort === 'year' && (typeof cursor.year === 'number' || cursor.year === null) && typeof cursor.title === 'string') return cursor;
      if (cursor.sort === 'added' && typeof cursor.addedAt === 'string') return cursor;
      if (cursor.sort === 'quality' && (typeof cursor.height === 'number' || cursor.height === null) && typeof cursor.title === 'string') return cursor;
    } catch { /* handled below */ }
    throw new Error('Invalid movie-list cursor');
  }

  private encodeCursor(sort: MovieSort, row: MovieListItemRow): string {
    const title = row.title_override ?? row.metadata_title ?? row.parsed_title;
    const cursor: MovieListCursor = sort === 'title' ? { sort, title, id: row.id } : sort === 'year' ? { sort, year: row.metadata_year ?? row.parsed_year, title, id: row.id } : sort === 'added' ? { sort, addedAt: row.added_at, id: row.id } : { sort, height: row.video_height, title, id: row.id };
    return Buffer.from(JSON.stringify(cursor)).toString('base64url');
  }

  private map = (row: MovieRow): Movie => ({
    id: row.id, title: displayMovieTitle(row), year: row.metadata_year ?? row.parsed_year, rawFilename: row.raw_filename, filePath: row.canonical_path,
    titleOverride: row.title_override, overview: row.overview, posterUrl: row.poster_file ? `/media/posters/${encodeURIComponent(row.poster_file)}` : null,
    backdropUrl: row.backdrop_file ? `/media/backdrops/${encodeURIComponent(row.backdrop_file)}` : null,
    genres: JSON.parse(row.genres_json), cast: JSON.parse(row.cast_json), rating: row.rating, runtime: row.runtime,
    imdbId: row.imdb_id, metadataStatus: row.metadata_status, metadataSource: row.metadata_source, mediaType: row.metadata_media_type, season: row.season, episode: row.episode, showKey: showKeyOf(row), fileSizeBytes: row.size,
    mediaInfo: row.media_probe_status === 'completed' ? {
      container: row.container_format, durationMs: row.duration_ms, width: row.video_width, height: row.video_height,
      videoCodec: row.video_codec, videoProfile: row.video_profile, videoBitRate: row.video_bit_rate, hdrFormat: row.hdr_format, tracks: [],
      pictureWidth: row.picture_status === 'done' ? row.picture_width : null, pictureHeight: row.picture_status === 'done' ? row.picture_height : null
    } : null,
    watched: Boolean(row.watched), resumePositionMs: row.resume_position_ms, missing: Boolean(row.missing), addedAt: row.added_at, shelves: [],
    ...extrasOf(row), fresh: freshOf(row)
  });

  private mapListItem = mapMovieListItem;
}

/** The list-card shape of a `movieSummarySelect` row; shared with repositories that list movies for other reasons. */
export function mapMovieListItem(row: MovieListItemRow): MovieListItem {
  return {
    nextUp: row.resume_position_ms === 0 ? (row.metadata_media_type === 'tv' ? 'episode' : 'collection') : null,
    id: row.id, title: displayMovieTitle(row), year: row.metadata_year ?? row.parsed_year,
    posterUrl: row.poster_file ? `/media/posters/${encodeURIComponent(row.poster_file)}` : null,
    resolution: formatResolution(row.video_height), hdrFormat: row.hdr_format, showKey: showKeyOf(row),
    watched: Boolean(row.watched), resumePositionMs: row.resume_position_ms, durationMs: row.duration_ms,
    missing: Boolean(row.missing), metadataStatus: row.metadata_status, shelves: [], fresh: freshOf(row)
  };
}
