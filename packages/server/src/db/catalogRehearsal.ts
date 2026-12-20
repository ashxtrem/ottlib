import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { createDatabase, migrateThrough24, migrate25And26 } from './db.js';
import { backupsDir, readSchemaVersion, SCHEMA_VERSION, vacuumInto, writeSchemaVersion } from './backupFile.js';
import { CatalogAuditRepository } from '../repositories/catalogAuditRepository.js';
import { CatalogRepository } from '../repositories/catalogRepository.js';
import { CatalogSearchRepository } from '../repositories/catalogSearchRepository.js';
import { CatalogTitleRepository } from '../repositories/catalogTitleRepository.js';
import { ProfileListRepository } from '../repositories/profileListRepository.js';
import { CatalogProjection } from '../services/catalogProjection.js';
import { groupFiles, summarize } from '../services/catalogGrouping.js';

function seed(db:Database.Database) {
  migrateThrough24(db);
  writeSchemaVersion(db,24);
  db.exec(`
    INSERT INTO folders(path) VALUES ('fixture');
    INSERT INTO profiles(name,color,created_at) SELECT 'Second',color,CURRENT_TIMESTAMP FROM profiles;
    WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<260)
    INSERT INTO movies(id,folder_id,canonical_path,raw_filename,parsed_title,size,mtime_ms,last_seen_at,
      metadata_status,metadata_media_type,metadata_source,provider_id,missing)
    SELECT i,1,'fixture/'||i,i||'.mkv','Example '||i,1,1,CURRENT_TIMESTAMP,
      CASE WHEN i=260 THEN 'pending' ELSE 'matched' END,'movie','tmdb',CAST((i+1)/2 AS TEXT),i>=259 FROM ids;
    UPDATE movies SET metadata_title=parsed_title WHERE metadata_status='matched';
    UPDATE movies SET logo_file='fixture.png',credits_mark_ms=60000,media_probe_status='failed' WHERE id=1;
    INSERT INTO shelves(name) VALUES('Queue');
    INSERT INTO shelf_movies(shelf_id,movie_id,position) VALUES(1,260,0),(1,1,1);
    INSERT INTO playback_progress(profile_id,movie_id,position_ms,duration_ms,shelf_id) VALUES(1,1,123,90000,1),(2,260,0,90000,1);
    INSERT INTO playback_history(profile_id,movie_id,method,started_at) VALUES(2,259,'direct',CURRENT_TIMESTAMP);
    INSERT INTO movie_watch_state(profile_id,movie_id,watched) VALUES(2,259,1);
    INSERT INTO downloaded_subtitles(movie_id,provider,remote_id,language,release_name,format,path,hearing_impaired,forced)
      VALUES(1,'fixture','1','eng','Test','srt','example.srt',0,0);
  `);
}

function project(db:Database.Database) {
  return new CatalogProjection(new CatalogRepository(db),new CatalogTitleRepository(db),new CatalogSearchRepository(db),new ProfileListRepository(db));
}

function compare(db:Database.Database,profile:number) {
  const legacy=new CatalogAuditRepository(db).shadow(profile);
  const files=new CatalogRepository(db).files(profile);
  const seen=new Set<number>();
  const groups=groupFiles(files,f=>f.titleId);
  const unresolved:number[]=[], missing:number[]=[];
  const kinds:Record<string,number>={};
  for (const entries of groups.values()) {
    const {item}=summarize(entries,false);
    kinds[item.kind]=(kinds[item.kind] ?? 0)+1;
    for (const file of entries) {
      assert(file.titleId && file.edition && !seen.has(file.id));
      seen.add(file.id);
      if (item.kind==='unresolved') unresolved.push(file.id);
      if (file.missing) missing.push(file.id);
    }
  }
  assert.equal(files.length,legacy.length);
  files.sort((a,b)=>a.id-b.id).forEach(({id,missing,position,watched},i)=>{
    const before=legacy[i];
    assert(before.id===id && before.missing===missing && before.position===position && before.watched===watched,
      'Legacy file or viewer state mismatch for profile '+profile+' at file '+id);
  });
  return {profile,files:seen.size,groups:groups.size,groupedAway:files.length-groups.size,kinds,
    mapped:seen.size-unresolved.length,unresolved,missing};
}

export async function rehearse(snapshot?:string) {
  const root=mkdtempSync(join(tmpdir(),'ottlib-shadow-'));
  const path=join(root,'library.sqlite');
  let db:Database.Database|undefined;
  try {
    if (snapshot) {
      assert(statSync(snapshot).isFile() && !['-wal','-shm','-journal'].some(s=>existsSync(snapshot+s)),
        'Provide a standalone offline backup');
      copyFileSync(snapshot,path);
    }
    db=new Database(path);
    db.pragma('foreign_keys=ON');
    if (!snapshot) seed(db);
    const version=readSchemaVersion(db);
    assert(version===24 || version===26,'Expected a schema 24 or 26 snapshot');
    const original=new CatalogAuditRepository(db).snapshot(version);
    if (version===24) {
      const backup=join(root,'before26.sqlite');
      vacuumInto(db,backup);
      db.close();
      copyFileSync(backup,path);
      db=new Database(path);
      db.pragma('foreign_keys=ON');
      migrate25And26(db);
      writeSchemaVersion(db,26);
      original.verify(new CatalogAuditRepository(db));
      if (!snapshot) db.exec(`
        UPDATE movies SET file_identity='fixture-1',relink_path='other.mkv',relink_folder_id=1 WHERE id=1;
        INSERT INTO playback_generations(movie_id,profile_id,generation,sequence) VALUES(1,1,'fixture',3);
      `);
    }
    const baseline=new CatalogAuditRepository(db).snapshot(26);
    db.close();
    db=createDatabase(root,{backupBeforeMigrate:true});
    const dir=backupsDir(root);
    const backup=new Database(join(dir,readdirSync(dir)[0]),{readonly:true});
    try { baseline.verify(new CatalogAuditRepository(backup)); } finally { backup.close(); }
    let audit=new CatalogAuditRepository(db);
    const initial=audit.checkpoint();
    assert.equal(initial.remaining,baseline.report.counts.movies);
    const committed=project(db).drainBatch();
    const checkpoint=audit.checkpoint();
    assert.equal(checkpoint.remaining,initial.remaining-committed);
    db.close();
    db=createDatabase(root);
    audit=new CatalogAuditRepository(db);
    assert.deepEqual(audit.checkpoint(),checkpoint);
    audit.replayFirst();
    const replay=audit.checkpoint();
    if (committed) assert.equal(replay.remaining,checkpoint.remaining+1);
    await project(db).drain();
    const drained=audit.checkpoint();
    assert.equal(drained.remaining,0);
    baseline.verify(audit);
    const migrated=audit.snapshot(SCHEMA_VERSION);
    db.close();
    db=createDatabase(root);
    audit=new CatalogAuditRepository(db);
    assert.equal(readSchemaVersion(db),SCHEMA_VERSION);
    assert.equal(project(db).drainBatch(),0);
    migrated.verify(audit);
    assert.deepEqual(db.pragma('foreign_key_check'),[]);
    assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
    const shadow=baseline.report.viewers.map(({id})=>compare(db!,id));
    return {source:original.report,baseline:baseline.report,initial,committed,checkpoint,replay,drained,
      migrated:migrated.report,shadow,rerunStable:true};
  } finally {
    if (db?.open) db.close();
    rmSync(root,{recursive:true,force:true});
  }
}
