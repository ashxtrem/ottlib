import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,describe,it,expect} from 'vitest';
import {buildApp} from '../app.js';
import {createDatabase} from '../db/db.js';
import {FolderRepository} from '../repositories/folderRepository.js';
import {MovieRepository} from '../repositories/movieRepository.js';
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
  function add(provider:string,episode?:number,filename='item'+count+'.mp4') {
    const id=++count;
    const path=join(root,filename);
    writeFileSync(path,'sample');
    movies.upsertScanned({folderId:folder.id,path,filename,title:'Atlas',year:2025,size:6,mtimeMs:1,seenAt:'2026-01-01T00:00:00.000Z'});
    movies.applyMetadata(id,{source:'tmdb',providerId:provider,mediaType:episode?'tv':'movie',season:episode?1:null,
      episode:episode ?? null,title:episode?'Atlas · S1E'+episode:'Atlas',year:2025,overview:null,posterFile:null,
      backdropFile:null,genres:['Drama'],cast:['Amélie Test'],rating:8,runtime:60,imdbId:null});
    return id;
  }
  const get=async(url:string)=>(await app.inject({url:'/api/'+url})).json();
  return {app,db,movies,add,get};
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

  it('fences a prior generation across an owner-verified common timeline',async()=>{
    const {app,db,add,get}=fixture();
    add('movie');add('movie');
    db.exec('UPDATE movies SET duration_ms=1800000');
    const review=await get('catalog/review');
    const response=await app.inject({method:'POST',url:'/api/catalog/identity',
      payload:{action:'timeline',movieId:1,targetId:2,confirmed:true,expectedRevision:review.revision}});
    expect(response.statusCode).toBe(200);
    expect(response.json().changes).toHaveLength(2);
    const first=await get('movies/1/playback?startProgress=1&intent=single');
    const save=(sequence:number)=>app.inject({method:'PUT',url:'/api/movies/1/progress',
      payload:{order:{generation:first.progressGeneration,sequence},positionMs:120000,durationMs:1800000}});
    expect((await save(1)).json().applied).toBe(true);
    expect((await get('movies/2')).resumePositionMs).toBe(120000);
    await get('movies/2/playback?startProgress=1&intent=single');
    expect((await save(2)).json().applied).toBe(false);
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
