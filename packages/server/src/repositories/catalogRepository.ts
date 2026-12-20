import type Database from 'better-sqlite3';
export interface Evidence {
  id: number; edition: string; raw_filename: string; parsed_title: string; title_override: string|null;
  metadata_title: string|null; metadata_status: string; metadata_media_type: string|null;
  metadata_source: string|null; provider_id: string|null; imdb_id: string|null;
  season: number|null; episode: number|null; genres_json: string; cast_json: string; directors_json:string|null; collection_name: string|null;
}
export interface CatalogFile extends Evidence {
  physicalEdition:string; mtime:number; titleId: string; year: number|null; missing: number; height: number|null; hdr: string|null;
  overview: string|null; rating: number|null; duration: number|null; poster: string|null; backdrop: string|null;
  collection: number|null; added: string; position: number|null; watched: number; updated: string|null;
  listed: number|null; languages: string|null; subtitles: string|null; size: number; runtime: number|null; completedAt: string|null;
}
const evidence = `m.id,COALESCE(c.timeline,c.edition) edition,m.raw_filename,m.parsed_title,m.title_override,m.metadata_title,m.metadata_status,
 m.metadata_media_type,m.metadata_source,m.provider_id,m.imdb_id,m.genres_json,m.cast_json,m.directors_json,m.collection_name`;

export class CatalogRepository {
  constructor(private readonly db: Database.Database) {}
  transaction<T>(act: () => T) { return this.db.transaction(act)(); }
  pending() {
    return this.db.prepare(`SELECT ${evidence},m.season,m.episode,coalesce(m.metadata_year,m.parsed_year) year,
      (SELECT id FROM catalog_titles WHERE id=c.title_id AND identity='file:'||c.edition
        AND c.manual_title IS NULL AND c.timeline IS NULL) unresolvedTitle,
      (SELECT group_concat(DISTINCT language) FROM media_tracks WHERE movie_id=m.id AND track_type IN ('audio','subtitle')) languages FROM catalog_files c JOIN movies m ON m.id=c.movie_id
      WHERE dirty=1 ORDER BY movie_id LIMIT 128`).all() as (Evidence & {year:number|null;languages:string|null;unresolvedTitle:string|null})[];
  }
  project(id: number, title: string, season: number|null, episode: number|null, normalized: string) {
    this.db.prepare('UPDATE catalog_files SET title_id=COALESCE(manual_title,?),season=?,episode=?,normalized=?,dirty=0 WHERE movie_id=?')
      .run(title,season,episode,normalized,id);
  }
  files(profile: number) {
    return this.db.prepare(`SELECT ${evidence},m.mtime_ms mtime,c.edition physicalEdition,c.title_id titleId,c.season,c.episode,COALESCE(m.metadata_year,m.parsed_year) year,
      m.missing,m.video_height height,m.hdr_format hdr,m.overview,m.rating,CASE WHEN m.media_probe_status='completed' THEN m.duration_ms END duration,m.poster_file poster,
      m.backdrop_file backdrop,m.collection_id collection,m.added_at added,p.position_ms position,w.watched,p.updated_at updated,
      l.sequence listed,m.size,m.runtime,t.languages,t.subtitles,CASE WHEN w.watched THEN w.updated_at END completedAt
      FROM catalog_files c JOIN movies m ON m.id=c.movie_id
      LEFT JOIN movie_watch_state w ON w.movie_id=m.id AND w.profile_id=@profile
      LEFT JOIN playback_progress p ON p.movie_id=m.id AND p.profile_id=@profile
      LEFT JOIN profile_list_items l ON l.title_id=c.title_id AND l.profile_id=@profile
      LEFT JOIN (SELECT movie_id,group_concat(DISTINCT CASE WHEN track_type='audio' THEN language END) languages, group_concat(DISTINCT CASE WHEN track_type='subtitle' THEN language END) subtitles FROM media_tracks GROUP BY movie_id) t ON t.movie_id=m.id
      WHERE c.dirty=0 ORDER BY c.title_id,c.season,c.episode,m.id`).all({profile}) as CatalogFile[];
  }
  personal(profile:number) {
    const changes=this.db.prepare(`SELECT movie_id AS id,position_ms AS position,updated_at AS updated FROM playback_progress
      WHERE profile_id=?`).all(profile) as {id:number;position:number;updated:string}[];
    const watches=this.db.prepare(`SELECT movie_id AS id,watched,CASE WHEN watched THEN updated_at END completedAt
      FROM movie_watch_state WHERE profile_id=?`).all(profile) as {id:number;watched:number;completedAt:string|null}[];
    const list=this.db.prepare('SELECT title_id AS title,sequence FROM profile_list_items WHERE profile_id=?')
      .all(profile) as {title:string;sequence:number}[];
    return { progress:new Map(changes.map(row=>[row.id,row])), watches:new Map(watches.map(row=>[row.id,row])),
      list:new Map(list.map(row=>[row.title,row.sequence])) };
  }
  assign(id:number,title:string,timeline:string|null) {
    this.db.prepare('UPDATE catalog_files SET manual_title=?,title_id=?,timeline=? WHERE movie_id=?').run(title,title,timeline,id);
  }
  interchangeable(a:number,b:number) {
    const rows=this.db.prepare(`SELECT c.timeline,c.title_id,c.season,c.episode,m.duration_ms
      FROM catalog_files c JOIN movies m ON m.id=c.movie_id WHERE c.movie_id IN (?,?) AND m.media_probe_status='completed'`).all(a,b) as {
      timeline:string|null;title_id:string|null;season:number|null;episode:number|null;duration_ms:number|null
    }[];
    if (rows.length!==2) return false;
    const [left,right]=rows;
    return Boolean(left.timeline && left.timeline===right.timeline && left.title_id && left.title_id===right.title_id &&
      left.duration_ms && left.duration_ms>0 && left.duration_ms===right.duration_ms && left.season===right.season && left.episode===right.episode);
  }
  verified(a:number,b:number) {
    const left=this.timeline(a);
    return Boolean(left && left===this.timeline(b));
  }
  edition(id:number) {
    return this.db.prepare('SELECT coalesce(timeline,edition) FROM catalog_files WHERE movie_id=?').pluck().get(id) as string|undefined;
  }
  successors(id:number,profile:number) {
    return this.db.prepare(`SELECT n.movie_id id,n.season,n.episode,c.season currentSeason,c.episode currentEpisode,
        coalesce(n.timeline,n.edition) edition,m.missing,p.position_ms position,w.watched
      FROM catalog_files c JOIN catalog_files n ON n.title_id=c.title_id
      JOIN movies m ON m.id=n.movie_id
      LEFT JOIN playback_progress p ON p.movie_id=m.id AND p.profile_id=@profile
      LEFT JOIN movie_watch_state w ON w.movie_id=m.id AND w.profile_id=@profile
      WHERE c.movie_id=@id AND c.dirty=0 AND n.dirty=0 AND c.season>0 AND c.episode>0 AND n.episode>0
        AND (n.season>c.season OR n.season=c.season AND n.episode>c.episode)
      ORDER BY n.season,n.episode,p.position_ms>0 DESC,p.updated_at DESC,m.video_height DESC,m.id`).all({id,profile}) as {
        id:number;season:number;episode:number;currentSeason:number;currentEpisode:number;edition:string;missing:number;position:number|null;watched:number
      }[];
  }
  timeline(id:number) {
    return this.db.prepare('SELECT timeline FROM catalog_files WHERE movie_id=?').pluck().get(id) as string|null|undefined;
  }
  peers(id:number) {
    return this.db.prepare('SELECT movie_id FROM catalog_files WHERE timeline=(SELECT timeline FROM catalog_files WHERE movie_id=?) AND movie_id<>?')
      .pluck().all(id,id) as number[];
  }
  invalidate(ids:number[]) {
    for (const id of ids) this.db.prepare('DELETE FROM playback_generations WHERE movie_id=?').run(id);
  }
  reconcile(a:number,b:number) {
    // Compare a viewer's entire state. Combining a partial watch on one copy with a completion
    // on another would manufacture a rewatch. An untouched copy has no state to conflict with.
    const conflict = this.db.prepare(`
      WITH viewers AS (
        SELECT movie_id, profile_id FROM playback_progress WHERE movie_id IN (@a, @b)
        UNION SELECT movie_id, profile_id FROM movie_watch_state WHERE movie_id IN (@a, @b)
      ), states AS (
        SELECT DISTINCT v.profile_id, p.position_ms, p.duration_ms, p.shelf_id AS progress_shelf,
          p.queue_context, w.watched, w.shelf_id AS watched_shelf
        FROM viewers v
        LEFT JOIN playback_progress p USING (movie_id, profile_id)
        LEFT JOIN movie_watch_state w USING (movie_id, profile_id)
      )
      SELECT profile_id FROM states GROUP BY profile_id HAVING count(*) > 1
    `).get({ a, b });
    if (conflict) return false;
    for (const [from,to] of [[a,b],[b,a]]) {
      this.db.prepare(`INSERT OR IGNORE INTO playback_progress(movie_id,profile_id,device_id,position_ms,duration_ms,updated_at,shelf_id,queue_context)
        SELECT ?,profile_id,device_id,position_ms,duration_ms,updated_at,shelf_id,queue_context FROM playback_progress WHERE movie_id=?`).run(to,from);
      this.db.prepare(`INSERT OR IGNORE INTO movie_watch_state(movie_id,profile_id,device_id,watched,updated_at,shelf_id)
        SELECT ?,profile_id,device_id,watched,updated_at,shelf_id FROM movie_watch_state WHERE movie_id=?`).run(to,from);
    }
    return true;
  }
  mirror(id:number,profile:number) {
    for (const peer of this.peers(id)) {
      this.db.prepare('DELETE FROM playback_progress WHERE movie_id=? AND profile_id=?').run(peer,profile);
      this.db.prepare(`INSERT INTO playback_progress(movie_id,profile_id,device_id,position_ms,duration_ms,updated_at,shelf_id,queue_context)
        SELECT ?,profile_id,device_id,position_ms,duration_ms,updated_at,shelf_id,queue_context FROM playback_progress WHERE movie_id=? AND profile_id=?`).run(peer,id,profile);
      this.db.prepare(`INSERT OR REPLACE INTO movie_watch_state(movie_id,profile_id,device_id,watched,updated_at,shelf_id)
        SELECT ?,profile_id,device_id,watched,updated_at,shelf_id FROM movie_watch_state WHERE movie_id=? AND profile_id=?`).run(peer,id,profile);
    }
  }
  artwork(id:number,profile:number) {
    return this.db.prepare(`SELECT m.id,m.poster_file poster,m.backdrop_file backdrop,m.size,m.mtime_ms mtime,c.edition physicalEdition,
      c.episode,m.missing,w.watched FROM movies m JOIN catalog_files c ON m.id=c.movie_id
      LEFT JOIN movie_watch_state w ON m.id=w.movie_id AND w.profile_id=? WHERE m.id=?`).get(profile,id) as
      Pick<CatalogFile,'id'|'poster'|'backdrop'|'size'|'physicalEdition'|'mtime'|'episode'|'missing'|'watched'>|undefined;
  }
}
