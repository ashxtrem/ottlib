import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,describe,it,expect} from 'vitest';
import {buildApp} from '../app.js';
import {createDatabase} from '../db/db.js';
import {FolderRepository} from '../repositories/folderRepository.js';
import {MovieRepository} from '../repositories/movieRepository.js';
import {MovieExtrasRepository} from '../repositories/movieExtrasRepository.js';
import {DisplacedViewerStateRepository} from '../repositories/displacedViewerStateRepository.js';
import {ShelfRepository} from '../repositories/shelfRepository.js';
import {ShelfMovieRepository} from '../repositories/shelfMovieRepository.js';
import {ProfileRepository} from '../repositories/profileRepository.js';
import {PROFILE_SESSION_HEADER} from '@ottlib/shared';
import {browsePageSchema,capabilitiesSchema,titleDetailSchema} from '@ottlib/shared/catalog';

const cleanup:Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const clean of cleanup.splice(0)) await clean();});
function fixture(localMaintenanceOnly=false) {
  const root=mkdtempSync(join(tmpdir(),'ottlib-catalog-'));
  const db=createDatabase(root);
  const folder=new FolderRepository(db).create(root);
  const movies=new MovieRepository(db);
  const app=buildApp(db,root,8081,{localMaintenanceOnly});
  cleanup.push(async()=>{await app.close();db.close();rmSync(root,{recursive:true,force:true});});
  let count=0;
  function add(provider:string,episode?:number,filename='item'+count+'.mp4',posterFile:string|null=null) {
    const id=++count;
    const path=join(root,filename);
    writeFileSync(path,'sample');
    movies.upsertScanned({folderId:folder.id,path,filename,title:'Atlas',year:2025,size:6,mtimeMs:1,seenAt:'2026-01-01T00:00:00.000Z'});
    movies.applyMetadata(id,{source:'tmdb',providerId:provider,mediaType:episode?'tv':'movie',season:episode?1:null,
      episode:episode ?? null,title:episode?'Atlas · S1E'+episode:'Atlas',year:2025,overview:null,posterFile,
      backdropFile:null,genres:['Drama'],cast:['Amélie Test'],rating:8,runtime:60,imdbId:null});
    return id;
  }
  const get=async(url:string)=>(await app.inject({url:'/api/'+url})).json();
  return {app,db,movies,add,get,root,folder};
}

describe('catalogue projection',()=>{
  it('groups before counts and paging, preserves distinct cuts and rejects stale cursors',async()=>{
    const {add,get,app,movies}=fixture();
    for(let i=1;i<=135;i++) add('one',i);
    add('two');add('two');add('three');add('one',136,'Atlas.S01E136-E137.mp4');
    const first=browsePageSchema.parse(await get('catalog?limit=1'));
    expect(first.total).toBe(4);
    expect(first.nextCursor).toBeTruthy();
    const show=(await get('catalog?kind=series')).items[0];
    const detail=titleDetailSchema.parse(await get('series/'+show.key));
    expect(detail.seasons[0].availableCount).toBe(135);
    const page=await get('series/'+show.key+'/seasons/'+detail.seasons[0].id+'?limit=60');
    expect(page.items[59].episode).toBe(60);
    expect((await get('series/'+show.key+'/seasons/'+detail.seasons[0].id+'?limit=60&cursor='+page.nextCursor)).items[0].episode).toBe(61);
    const films=browsePageSchema.parse(await get('search?q=amelie&kind=movie&group=actor'));
    expect(films.total).toBe(2);
    const film=films.items.find(item=>item.versionCount===2)!;
    const versions=titleDetailSchema.parse(await get('titles/'+film.key)).versions;
    expect(versions[0].editionId).not.toBe(versions[1].editionId);
    movies.markUnmatched(135);
    const stale=await app.inject({url:'/api/catalog?limit=1&cursor='+first.nextCursor});
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({error:'REVISION_CONFLICT',restart:true});
  });

  it('refreshes search facets and aliases and keeps roles and exact IDs separate',async()=>{
    const {add,get,db}=fixture();
    add('one');
    db.exec(`UPDATE movies SET title_override='Compass',parsed_title='Map',imdb_id='TT12345',
      directors_json='["Nora Test","Kai Reed"]';
      INSERT INTO media_tracks(movie_id,track_type,track_source,track_order,language) VALUES(1,'audio','embedded',1,'hin')`);
    expect((await get('search?q=map+2025+hin')).total).toBe(1);
    expect((await get('search?q=atlas&group=title')).total).toBe(1);
    expect((await get('search?q=nora&group=director')).total).toBe(1);
    expect((await get('search?q=test+kai&group=director')).total).toBe(0);
    expect((await get('search?q=nora&group=actor')).total).toBe(0);
    expect((await get('search?q=tt1234')).total).toBe(0);
    expect((await get('search?q=tt12345')).total).toBe(1);
    db.exec("UPDATE media_tracks SET language='deu'; UPDATE movies SET metadata_year=2024");
    expect((await get('search?q=atlas+2024+deu')).total).toBe(1);
    expect((await get('search?q=map+2025+hin')).total).toBe(0);
    db.exec("UPDATE movies SET metadata_status='pending'");
    expect((await get('search?q=amelie&group=actor')).total).toBe(0);
  });

  it('finds spelling candidates beyond the first 2000 title IDs',async()=>{
    const {add,get,db}=fixture();
    add('one');
    db.exec(`INSERT INTO catalog_titles(id,identity) VALUES('zzzz','manual:late');
      UPDATE movies SET title_override='Sunrise';
      UPDATE catalog_files SET manual_title='zzzz';
      WITH RECURSIVE ids(n) AS (VALUES(2) UNION ALL SELECT n+1 FROM ids WHERE n<2010)
      INSERT INTO movies(folder_id,canonical_path,raw_filename,parsed_title,size,mtime_ms,last_seen_at)
      SELECT 1,'path'||n,n||'.mkv','Example '||n,1,1,CURRENT_TIMESTAMP FROM ids`);
    const page=await get('search?q=sunrize');
    expect(page.items).toMatchObject([{title:'Sunrise',reason:'Similar spelling'}]);
  });

  it('uses the next available episode for series art without changing the missing premiere decision',async()=>{
    const {app,add,get,movies,folder}=fixture();
    add('series',1,undefined,'premiere.jpg');
    const show=async()=>(await get('catalog?kind=series')).items[0];
    const original=(await show()).artwork.poster240;
    expect(original).toContain('/api/artwork/1/poster/240/');
    movies.markFolderMissing(folder.id);
    add('series',2,undefined,'second.jpg');
    const item=await show();
    expect(item).toMatchObject({available:true,canPlay:false,selectedEpisode:1,posterUrl:'/media/posters/second.jpg'});
    expect(item.artwork.poster240).toContain('/api/artwork/2/poster/240/');
    expect(item.artwork.fallback480).toContain('/api/artwork/2/fallback/480/');
    expect((await app.inject({url:original})).statusCode).toBe(404);
    movies.markFolderMissing(folder.id);
    const unavailable=await show();
    expect(unavailable.available).toBe(false);
    expect(unavailable.artwork).toEqual({});
    expect((await get('catalog?kind=episode')).items.map((episode:{artwork:unknown})=>episode.artwork)).toEqual([{},{}]);
  });

  it('offers revisioned stills only while watched, with a local fallback',async()=>{
    const {add,get,db,app}=fixture();
    add('series',1);
    const artwork=async()=>(await get('catalog?kind=episode')).items[0].artwork;
    const unseen=await artwork();
    expect(unseen.fallback480).toContain('/fallback/480/');
    expect(unseen.still480).toBeUndefined();
    db.exec('INSERT INTO movie_watch_state(movie_id,profile_id,watched) VALUES(1,1,1)');
    const watched=await artwork();
    expect(watched.still480).toContain('/still/480/');
    db.exec('UPDATE movie_watch_state SET watched=0');
    expect((await app.inject({url:watched.still480})).statusCode).toBe(404);
  });

  it('keeps personal edits profile-scoped and separate from restricted maintenance',async()=>{
    const {app,db,add,get}=fixture(true);
    add('one');
    const lan={remoteAddress:'192.168.1.11'};
    const capabilities=capabilitiesSchema.parse((await app.inject({...lan,url:'/api/capabilities'})).json());
    expect(capabilities.permissions).toEqual({localOnly:true,canMaintain:false});
    const key=(await get('catalog')).items[0].key;
    expect((await app.inject({...lan,url:'/api/catalog/review'})).statusCode).toBe(403);
    for (let i=0;i<2;i++) expect((await app.inject({...lan,method:'PUT',url:'/api/profiles/current/list/'+key})).statusCode).toBe(200);
    expect((await get('profiles/current/list')).total).toBe(1);
    expect((await app.inject({...lan,method:'POST',url:'/api/profiles/current/filters',payload:{name:'Bad',rules:{sql:'unsafe'}}})).statusCode).toBe(400);
    const other=new ProfileRepository(db).create({name:'Second',color:'#17c964',pinHash:null});
    expect((await app.inject({...lan,url:'/api/catalog'})).statusCode).toBe(409);
    const session=await app.inject({...lan,method:'POST',url:'/api/profiles/'+other.id+'/select',payload:{}});
    const headers={[PROFILE_SESSION_HEADER]:session.json().token};
    expect((await app.inject({...lan,headers,url:'/api/profiles/current/list'})).json().total).toBe(0);
  });

  it.each(['conflict', 'separate viewers', 'rewatch'])('reconciles complete viewer state for %s', async mode => {
    const { app, db, add, movies } = fixture();
    add('same'); add('same');
    db.exec("UPDATE movies SET media_probe_status='completed',duration_ms=1800000");
    const profiles = new ProfileRepository(db);
    const owner = profiles.getOwner()!.id;
    const second = profiles.create({ name: 'Second', color: '#17c964', pinHash: null }).id;
    async function session(id: number) {
      const result = await app.inject({ method: 'POST', url: '/api/profiles/' + id + '/select', payload: {} });
      return { [PROFILE_SESSION_HEADER]: result.json().token };
    }
    const headers = await session(owner);
    const other = await session(second);
    async function save(id: number, terminal: boolean, viewer = headers) {
      const path = '/api/movies/' + id;
      const start = await app.inject({ url: path + '/playback?startProgress=1&intent=single', headers: viewer });
      const order = { generation: start.json().progressGeneration, sequence: 1 };
      const response = await app.inject(terminal
        ? { method: 'POST', url: path + '/complete', headers: viewer, payload: { order } }
        : { method: 'PUT', url: path + '/progress', headers: viewer, payload: { order, positionMs: 240000, durationMs: 1800000 } });
      expect(response.statusCode).toBe(200);
    }
    if (mode === 'rewatch') await save(1, true);
    await save(1, false);
    if (mode !== 'rewatch') await save(2, true, mode === 'separate viewers' ? other : headers);
    const review = (await app.inject({ url: '/api/catalog/review', headers })).json();
    const response = await app.inject({ method: 'POST', url: '/api/catalog/identity', headers,
      payload: { action: 'timeline', movieId: 1, targetId: 2, confirmed: true, expectedRevision: review.revision } });
    if (mode === 'conflict') {
      expect(response.statusCode).toBe(409);
      expect(response.json().error).toBe('TIMELINE_CONFLICT');
      expect(movies.get(1, owner)).toMatchObject({ watched: false, resumePositionMs: 240000 });
      expect(movies.get(2, owner)).toMatchObject({ watched: true, resumePositionMs: null });
      expect(db.prepare('SELECT count(*) FROM catalog_files WHERE timeline IS NOT NULL').pluck().get()).toBe(0);
    } else {
      expect(response.statusCode).toBe(200);
      for (const id of [1, 2]) {
        expect(movies.get(id, owner)).toMatchObject({ watched: mode === 'rewatch', resumePositionMs: 240000 });
        expect(movies.get(id, second)).toMatchObject({ watched: mode === 'separate viewers', resumePositionMs: null });
      }
    }
  });

  it('fences a prior generation across an owner-verified common timeline',async()=>{
    const {app,db,add,get}=fixture();
    add('movie');add('movie');
    db.exec("UPDATE movies SET media_probe_status='completed',duration_ms=1800000");
    const review=await get('catalog/review');
    const response=await app.inject({method:'POST',url:'/api/catalog/identity',
      payload:{action:'timeline',movieId:1,targetId:2,confirmed:true,expectedRevision:review.revision}});
    expect(response.statusCode).toBe(200);
    expect(response.json().changes).toHaveLength(2);
    const first=await get('movies/1/playback?startProgress=1&intent=single');
    const save=(sequence:number)=>app.inject({method:'PUT',url:'/api/movies/1/progress',
      payload:{order:{generation:first.progressGeneration,sequence},positionMs:120000,durationMs:1800000}});
    expect((await save(1)).json()).toMatchObject({applied:true,resumePositionMs:120000});
    expect((await get('movies/2')).resumePositionMs).toBe(120000);
    await get('movies/2/playback?startProgress=1&intent=single');
    expect((await save(2)).json().applied).toBe(false);
  });

  it.each([true,false])('never requeues a verified peer on completion (another title %s)',async(another)=>{
    const {app,db,add,get}=fixture();
    add('same');add('same');
    if (another) add('other');
    db.exec("UPDATE movies SET media_probe_status='completed',duration_ms=1800000");
    const review=await get('catalog/review');
    const verified=await app.inject({method:'POST',url:'/api/catalog/identity',
      payload:{action:'timeline',movieId:1,targetId:2,confirmed:true,expectedRevision:review.revision}});
    expect(verified.statusCode).toBe(200);
    const shelf=new ShelfRepository(db).create('Versions');
    new ShelfMovieRepository(db).addMovies(shelf.id,another?[1,2,3]:[1,2]);
    const {progressGeneration:generation}=await get('movies/1/playback?startProgress=1&intent=orderedShelf&shelfId='+shelf.id);
    const decision=await get('movies/1/next?decision=details&generation='+generation);
    expect(decision.target?.id ?? null).toBe(another?3:null);
    const completed=await app.inject({method:'POST',url:'/api/movies/1/complete',payload:{order:{generation,sequence:1}}});
    expect(completed.statusCode).toBe(200);
    for (const id of [1,2]) expect(await get('movies/'+id)).toMatchObject({watched:true,resumePositionMs:null});
    if (another) expect((await get('movies/3')).resumePositionMs).toBe(0);
  });

  it('uses Play all even on TV episodes and prompts after the order changes',async()=>{
    const {app,db,add,get}=fixture();
    add('one',1);add('one',2);add('two');
    const shelf=new ShelfRepository(db).create('Watch together');
    const items=new ShelfMovieRepository(db);
    items.addMovies(shelf.id,[1,3,2]);
    const {progressGeneration:generation}=await get('movies/1/playback?startProgress=1&intent=orderedShelf&shelfId='+shelf.id);
    const url='movies/1/next?decision=details&generation='+generation;
    expect(await get(url)).toMatchObject({target:{id:3},autoplay:true});
    items.replaceOrder(shelf.id,[1,2,3]);
    expect(await get(url)).toMatchObject({target:{id:2},reason:'changed',requiresConfirmation:true,autoplay:false});
    await app.inject({method:'POST',url:'/api/movies/1/complete',payload:{order:{generation,sequence:1}}});
    expect((await get('movies/2')).resumePositionMs).toBeNull();
    expect((await get('movies/3')).resumePositionMs).toBeNull();
  });

  it('journals explicit splits and merges and refuses stale owner decisions',async()=>{
    const {app,add,get}=fixture();
    add('movie');add('movie');
    const initial=await get('catalog/review');
    const change=(action:string,expectedRevision:string)=>app.inject({method:'POST',url:'/api/catalog/identity',
      payload:{action,movieId:1,targetId:2,expectedRevision,confirmed:true}});
    const split=await change('split',initial.revision);
    expect(split.json().changes[0].oldTitle).toBe(initial.files[0].titleId);
    expect((await get('catalog')).total).toBe(2);
    expect((await change('merge',initial.revision)).statusCode).toBe(409);
    expect((await change('merge',split.json().revision)).statusCode).toBe(200);
    expect((await get('catalog')).total).toBe(1);
  });

  it('archives displaced viewer data and refuses stale writes when another file replaces a path',async()=>{
    const {add,app,db,get,movies,root}=fixture();
    add('one');
    const {profileId}=await get('capabilities');
    const {progressGeneration:generation}=await get('movies/1/playback?startProgress=1&intent=single');
    const save=(sequence:number)=>app.inject({method:'PUT',url:'/api/movies/1/progress',
      payload:{order:{generation,sequence},positionMs:150000,durationMs:500000}});
    expect((await save(1)).json()).toMatchObject({applied:true,resumePositionMs:150000});
    movies.upsertScanned({folderId:1,path:join(root,'item0.mp4'),filename:'item0.mp4',title:'Replacement',
      year:null,size:999,mtimeMs:2,seenAt:'2026-01-02T00:00:00.000Z'});
    expect((await save(2)).json().applied).toBe(false);
    expect((await get('movies/1')).resumePositionMs).toBeNull();
    const [archive]=new DisplacedViewerStateRepository(db).list(profileId,1);
    expect(archive.positionMs).toBe(150000);
    expect(archive.matchesOriginal).toBe(false);
    const denied=await app.inject({method:'POST',url:'/api/movies/1/displaced-state',payload:{archiveId:archive.id,confirmed:true}});
    expect(denied.statusCode).toBe(409);
    const second=await get('movies/1/playback?startProgress=1&intent=single');
    const saved=await app.inject({method:'PUT',url:'/api/movies/1/progress',
      payload:{order:{generation:second.progressGeneration,sequence:1},positionMs:80000,durationMs:500000}});
    expect(saved.json().applied).toBe(true);
    const sessions=db.prepare(`SELECT end_position_ms position,json_extract(displaced_origin,'$.title') title
      FROM playback_history WHERE profile_id=? AND movie_id=1 ORDER BY id`).all(profileId);
    expect(sessions).toEqual([{position:150000,title:'Atlas'},{position:80000,title:null}]);
  });

  it.each([
    {projected:false,accepted:false},{projected:true,accepted:false},
    {projected:false,accepted:true},{projected:true,accepted:true}
  ])('recovers exact evidence with projected=$projected accepted=$accepted',async({projected,accepted})=>{
    const {app,db,add,get,movies,root}=fixture();
    add('one');
    const scan=(fileIdentity:string)=>movies.upsertScanned({folderId:1,path:join(root,'item0.mp4'),filename:'item0.mp4',
      title:'Atlas',year:2025,size:6,mtimeMs:1,fileIdentity,seenAt:'2026-01-01T00:00:00.000Z'});
    scan('original');
    if (!accepted) movies.markUnmatched(1);
    if (projected) await get('catalog');
    const {profileId}=await get('capabilities');
    const save=await app.inject({method:'PUT',url:'/api/movies/1/progress',payload:{positionMs:160000,durationMs:500000}});
    expect(save.statusCode).toBe(200);
    scan('replacement');
    const archive=new DisplacedViewerStateRepository(db);
    expect(archive.list(profileId,1)[0].matchesOriginal).toBe(false);
    scan('original');
    if (accepted) {
      expect(archive.list(profileId,1)[0].matchesOriginal).toBe(false);
      movies.applyMetadata(1,{source:'tmdb',providerId:'one',mediaType:'movie',title:'Atlas',year:2025,
        overview:null,posterFile:null,backdropFile:null,genres:[],cast:[],rating:null,runtime:null,imdbId:null});
    }
    const [entry]=archive.list(profileId,1);
    expect(entry.matchesOriginal).toBe(true);
    const result=await app.inject({method:'POST',url:'/api/movies/1/displaced-state',
      payload:{archiveId:entry.id,confirmed:true}});
    expect(result.statusCode).toBe(200);
    expect((await get('movies/1')).resumePositionMs).toBe(160000);
    expect(archive.list(profileId,1)).toEqual([]);
  });

  it.each(['first match', 'replacement', 'different provider ID'])('guards My List during %s', async change => {
    const { app, add, get, movies, root, db } = fixture();
    add('initial');
    if (change !== 'different provider ID') movies.markUnmatched(1);
    const original = (await get('catalog')).items[0];
    expect(original.kind).toBe(change === 'different provider ID' ? 'movie' : 'unresolved');
    const list = 'profiles/current/list';
    expect((await app.inject({ method: 'PUT', url: '/api/' + list + '/' + original.key })).statusCode).toBe(200);
    const sequence = db.prepare('SELECT sequence FROM profile_list_items').pluck().get();
    if (change === 'replacement') {
      movies.upsertScanned({ folderId: 1, path: join(root, 'item0.mp4'), filename: 'item0.mp4',
        title: 'Replacement', year: null, size: 999, mtimeMs: 2, seenAt: '2026-01-02T00:00:00.000Z' });
    }
    movies.applyMetadata(1, { source: 'tmdb', providerId: 'accepted', mediaType: 'movie', title: 'Atlas', year: 2025,
      overview: null, posterFile: null, backdropFile: null, genres: [], cast: [], rating: null, runtime: null, imdbId: null });
    const saved = await get(list);
    const current = (await get('catalog')).items[0];
    expect(current.key).not.toBe(original.key);
    expect(current.kind).toBe('movie');
    expect(current.inList).toBe(change === 'first match');
    expect(saved.items).toEqual(change === 'first match' ? [expect.objectContaining({ key: current.key })] : []);
    expect(db.prepare('SELECT sequence, title_id FROM profile_list_items').all()).toEqual([
      { sequence, title_id: change === 'first match' ? current.key : original.key }
    ]);
  });

  it('retains title membership through partial enrichment, conflicting IDs and an explicit merge',async()=>{
    const {app,db,add,get}=fixture();
    add('one');add('one');
    const key=(await get('catalog')).items[0].key;
    await app.inject({method:'PUT',url:'/api/profiles/current/list/'+key});
    db.exec("UPDATE movies SET imdb_id='tt001' WHERE id=1");
    expect((await get('catalog')).items).toMatchObject([{key,inList:true,versionCount:2}]);
    db.exec("UPDATE movies SET imdb_id='tt002' WHERE id=2");
    expect((await get('catalog')).total).toBe(2);
    const review=await get('catalog/review');
    const merged=await app.inject({method:'POST',url:'/api/catalog/identity',payload:{
      action:'merge',movieId:1,targetId:2,expectedRevision:review.revision,confirmed:true}});
    expect(merged.statusCode).toBe(200);
    expect((await get('profiles/current/list')).items).toMatchObject([{versionCount:2}]);
  });

  it('offers a deliberate alternative to an unavailable cut without transferring progress',async()=>{
    const {app,db,add,get}=fixture();
    add('one');add('one');
    await app.inject({method:'PUT',url:'/api/movies/1/progress',payload:{positionMs:145000,durationMs:480000}});
    const editionId=(await get('catalog')).items[0].editionId;
    db.exec('UPDATE movies SET missing=1 WHERE id=1');
    const item=(await get('catalog')).items[0];
    expect(item).toMatchObject({movieId:null,editionId,resumePositionMs:145000,requiresConfirmation:true,canPlay:false});
    expect((await get('titles/'+item.key+'/versions'))[0]).toMatchObject({movieId:2,resumePositionMs:null});
  });

  it('separates verified director credits from actors and respects private membership on a typo',async()=>{
    const {add,get,db}=fixture();
    add('one');
    expect((await get('catalog')).items[0].metadataIncomplete).toBe(true);
    new MovieExtrasRepository(db).applyExtras(1,{directors:['First Director'],castMembers:[],logoFile:null,collection:null,trailerKey:null});
    expect((await get('search?group=director&q=First')).items[0]).toMatchObject({directors:['First Director'],metadataIncomplete:false});
    expect((await get('search?group=actor&q=First')).total).toBe(0);
    expect((await get('profiles/current/list?q=atlaa')).total).toBe(0);
    expect((await get('search?q=atlaa')).total).toBe(1);
  });

  it('keeps manual episode splits out of next decisions and prompts for competing editions',async()=>{
    const {app,add,get}=fixture();
    add('one',1);add('one',2);add('one',2);
    const url='movies/1/next?decision=details&intent=series';
    expect(await get(url)).toMatchObject({requiresConfirmation:true,autoplay:false,reason:'edition'});
    for (const movieId of [2,3]) {
      const review=await get('catalog/review');
      const split=await app.inject({method:'POST',url:'/api/catalog/identity',payload:{
        action:'split',movieId,expectedRevision:review.revision,confirmed:true}});
      expect(split.statusCode).toBe(200);
    }
    expect((await get(url)).target).toBeNull();
  });

  it('keeps the shelf revision on resume and clears it on explicit single',async()=>{
    const {app,db,add,get}=fixture();
    add('one');add('two');add('three');
    const shelf=new ShelfRepository(db).create('Play all');
    const items=new ShelfMovieRepository(db);
    items.addMovies(shelf.id,[1,2,3]);
    const start=async(intent:string)=>(await get('movies/1/playback?startProgress=1&intent='+intent)).progressGeneration;
    const generation=await start('orderedShelf&shelfId='+shelf.id);
    await app.inject({method:'PUT',url:'/api/movies/1/progress',payload:{
      positionMs:50000,durationMs:150000,order:{generation,sequence:1}}});
    items.replaceOrder(shelf.id,[1,3,2]);
    const decision=async(intent:string)=>get('movies/1/next?decision=details&generation='+await start(intent));
    expect(await decision('resume')).toMatchObject({reason:'changed',autoplay:false});
    expect(await decision('single')).toMatchObject({target:null});
    expect(await decision('resume')).toMatchObject({target:null});
  });

  it('does not queue a gap or inherit a series for single play',async()=>{
    const {app,add,get}=fixture();
    add('one',1);add('one',3);
    for (const intent of ['series','single']) {
      const {progressGeneration:generation}=await get('movies/1/playback?startProgress=1&intent='+intent);
      const next=await get('movies/1/next?decision=details&generation='+generation);
      expect(next.autoplay).toBe(false);
      if (intent==='single') expect(next.target).toBeNull();
      else expect(next).toMatchObject({requiresConfirmation:true,gap:true,target:{id:2}});
      const completion=await app.inject({method:'POST',url:'/api/movies/1/complete',payload:{order:{generation,sequence:1}}});
      expect(completion.statusCode).toBe(200);
      expect((await get('movies/2')).resumePositionMs).toBeNull();
    }
  });
});
