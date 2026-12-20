import type Database from 'better-sqlite3';

import type {DisplacedViewerState} from '@ottlib/shared/catalog';
export class DisplacedViewerStateRepository {
  constructor(private readonly db:Database.Database) {}
  list(profile:number,movie:number):DisplacedViewerState[] {
    const rows=this.db.prepare(`SELECT d.id,d.position_ms positionMs,d.watched,d.archived_at archivedAt,
      (m.missing=0 AND length(trim(d.old_identity))>0 AND d.old_identity=m.file_identity AND d.old_size=m.size AND
       abs(d.old_mtime-m.mtime_ms)<=0.001 AND c.timeline IS NULL AND (
         (d.old_evidence IS NULL AND d.title_id=c.title_id AND c.dirty=0) OR
         json_extract(d.old_evidence,'$.matched')=0 OR
         (m.metadata_status='matched' AND m.metadata_media_type IS json_extract(d.old_evidence,'$.kind')
          AND m.season IS json_extract(d.old_evidence,'$.season') AND m.episode IS json_extract(d.old_evidence,'$.episode')
          AND m.metadata_source IS json_extract(d.old_evidence,'$.source')
          AND m.provider_id IS json_extract(d.old_evidence,'$.providerId')
          AND (json_extract(d.old_evidence,'$.imdbId') IS NULL OR m.imdb_id=json_extract(d.old_evidence,'$.imdbId')))
       )) matchesOriginal
      FROM displaced_viewer_state d JOIN movies m ON m.id=d.movie_id JOIN catalog_files c ON c.movie_id=m.id
      WHERE d.profile_id=? AND d.movie_id=? ORDER BY d.id DESC LIMIT 50`).all(profile,movie) as DisplacedViewerState[];
    return rows.map(r=>({...r,matchesOriginal:Boolean(r.matchesOriginal)}));
  }

  restore(profile:number,movie:number,id:number) {
    return this.db.transaction(()=>{
      if (!this.list(profile,movie).some(entry=>entry.id===id && entry.matchesOriginal)) return false;
      for (const table of ['playback_progress','movie_watch_state','playback_generations']) {
        if (this.db.prepare('SELECT 1 FROM '+table+' WHERE profile_id=? AND movie_id=?').get(profile,movie)) return false;
      }
      this.db.prepare(`INSERT INTO playback_progress(movie_id,profile_id,device_id,position_ms,duration_ms,updated_at)
        SELECT movie_id,profile_id,progress_device,position_ms,duration_ms,progress_at FROM displaced_viewer_state
        WHERE id=? AND position_ms IS NOT NULL`).run(id);
      this.db.prepare(`INSERT INTO movie_watch_state(movie_id,profile_id,device_id,watched,updated_at)
        SELECT movie_id,profile_id,watch_device,watched,watched_at FROM displaced_viewer_state
        WHERE id=? AND watched IS NOT NULL`).run(id);
      this.db.prepare('DELETE FROM displaced_viewer_state WHERE id=?').run(id);
      return true;
    })();
  }
}
