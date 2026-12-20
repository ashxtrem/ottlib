import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const tables = ['folders','movies','profiles','movie_hides','playback_history','playback_progress',
  'movie_watch_state','profile_auto_skip','shelves','shelf_movies','media_tracks','downloaded_subtitles',
  'collections','recommendation_signals','movie_match_candidates'];

export class CatalogAuditRepository {
  constructor(private readonly db:Database.Database) {}

  checkpoint() {
    return this.db.prepare('SELECT count(*) remaining,min(movie_id) next FROM catalog_files WHERE dirty=1')
      .get() as {remaining:number;next:number|null};
  }

  replayFirst() {
    // Model a change to an already committed row while backfill is interrupted.
    this.db.exec('UPDATE catalog_files SET dirty=1 WHERE movie_id=(SELECT min(movie_id) FROM catalog_files)');
  }

  snapshot(version:number) {
    const names = [...tables];
    if (version>=26) names.push('playback_generations');
    if (version>=27) names.push('catalog_files','catalog_titles','installation_state');
    const summaries = names.map(name=>{
      const columns=(this.db.pragma('table_info('+name+')') as {name:string}[]).map(c=>c.name);
      return {name,columns,...this.measure(name,columns)};
    });
    const extras=this.db.prepare(`SELECT count(*) FROM movies WHERE cast_members_json IS NOT NULL OR
      logo_file IS NOT NULL OR collection_id IS NOT NULL OR trailer_key IS NOT NULL OR ratings_json IS NOT NULL
      OR extras_fetched_at IS NOT NULL`).pluck().get() as number;
    const missing=this.db.prepare('SELECT count(*) FROM movies WHERE missing<>0').pluck().get() as number;
    const profiles=this.db.prepare('SELECT id FROM profiles ORDER BY id').pluck().all() as number[];
    const counts=Object.fromEntries(summaries.map(t=>[t.name,t.count]));
    const viewers=profiles.map(id=>({id,counts:Object.fromEntries(summaries.filter(t=>t.columns.includes('profile_id'))
      .map(t=>[t.name,t.byProfile.get(id) ?? 0]))}));
    return {
      report:{version,counts,extras,missing,viewers},
      verify:(other:CatalogAuditRepository)=>{
        for (const t of summaries) assert.equal(other.measure(t.name,t.columns).digest,t.digest,t.name+' changed');
      }
    };
  }

  private measure(table:string,columns:string[]) {
    const fields=columns.map(c=>'"'+c.replaceAll('"','""')+'"').join(',');
    const hash=createHash('sha256');
    const byProfile=new Map<number,number>();
    let count=0;
    for (const row of this.db.prepare('SELECT '+fields+' FROM '+table+' ORDER BY rowid').safeIntegers().iterate() as Iterable<Record<string,unknown>>) {
      hash.update(JSON.stringify(row,(_,value)=>typeof value==='bigint'?String(value):value)+'\n');
      count++;
      const profile=Number(row.profile_id);
      if (profile) byProfile.set(profile,(byProfile.get(profile) ?? 0)+1);
    }
    return {digest:hash.digest('hex'),count,byProfile};
  }

  shadow(profile:number) {
    return this.db.prepare(`SELECT m.id,m.missing,p.position_ms position,w.watched FROM movies m
      LEFT JOIN playback_progress p ON p.movie_id=m.id AND p.profile_id=@profile
      LEFT JOIN movie_watch_state w ON w.movie_id=m.id AND w.profile_id=@profile ORDER BY m.id`)
      .all({profile}) as {id:number;missing:number;position:number|null;watched:number|null}[];
  }
}
