import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,it,expect,vi} from 'vitest';
import {buildApp} from '../app.js';
import {createDatabase} from '../db/db.js';
import {FolderRepository} from '../repositories/folderRepository.js';
import {MovieRepository} from '../repositories/movieRepository.js';
import {PROFILE_SESSION_HEADER} from '@ottlib/shared';

const cleanup:Array<()=>Promise<void>>=[];
afterEach(async()=>{
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const clean of cleanup.splice(0)) await clean();
});

async function setup(localMaintenanceOnly=false) {
  for (const flag of ['HISTORY','KIDS','PAIRING','MARKERS','MARKER_ANALYSIS']) vi.stubEnv('OTTLIB_'+flag,'1');
  const root=mkdtempSync(join(tmpdir(),'ottlib-house-'));
  const db=createDatabase(root);
  const folder=new FolderRepository(db).create(root);
  const movies=new MovieRepository(db);
  for (const title of ['Atlas','Restricted']) {
    const filename=title+'.mp4',path=join(root,filename);
    writeFileSync(path,'sample');
    const {id}=movies.upsertScanned({folderId:folder.id,path,filename,title,year:2025,size:6,mtimeMs:1,seenAt:'2026-01-01T00:00:00.000Z'});
    movies.applyMediaInfo(id,{container:'MKV',durationMs:600000,width:1920,height:1080,videoCodec:'H264',
      videoProfile:null,videoBitRate:null,hdrFormat:null});
  }
  const app=buildApp(db,root,8081,{localMaintenanceOnly});
  cleanup.push(async()=>{await app.close();db.close();rmSync(root,{recursive:true,force:true});});
  const call=(url:string,session?:string,method:'GET'|'PUT'|'POST'|'DELETE'='GET',payload?:Record<string,unknown>,lan=false)=>
    app.inject({url,method,payload,headers:session?{[PROFILE_SESSION_HEADER]:session}:{},
      remoteAddress:lan?'192.168.1.11':'127.0.0.1'});
  const select=async(id:number)=>(await call('/api/profiles/'+id+'/select',undefined,'POST',{})).json().token as string;
  const owner=await select(1);
  expect((await call('/api/profiles',owner,'POST',{name:'Junior',color:'#e50914'})).statusCode).toBe(201);
  return {call,owner,select,db};
}

const rule={ceiling:10,allowUnrated:false,allow:[],deny:[]};
const policy='/api/profiles/2/policy';

it('protects selection, browse, media, legacy and direct links even with a stale session',async()=>{
  const {call,owner,select,db}=await setup(true);
  const old=await select(2);
  expect((await call(policy,owner,'PUT',rule)).statusCode).toBe(409);
  expect((await call('/api/profiles/1/pin',owner,'PUT',{pin:'1234'})).statusCode).toBe(200);
  expect((await call(policy,owner,'PUT',rule,true)).statusCode).toBe(403);
  await call('/api/movies/1/classification',owner,'PUT',{age:9});
  expect((await call(policy,owner,'PUT',rule)).statusCode).toBe(200);
  expect((await call('/api/catalog',old)).statusCode).toBe(409);
  const kid=await select(2);
  expect((await call('/api/capabilities',kid)).json().features.restricted).toBe(1);
  expect((await call('/api/catalog',kid)).json().total).toBe(1);
  expect((await call('/api/search/suggest?q=Restricted',kid)).json().total).toBe(0);
  expect((await call('/api/catalog/file/2',kid)).statusCode).toBe(404);
  expect((await call('/api/catalog/file/1',kid)).statusCode).toBe(200);
  for (const url of ['/api/movies','/api/movies/2','/api/stream/2?key=old','/api/movies/2/playback',
    '/api/movies/2/frame?t=1','/api/movies/2/subtitles/0','/api/stream/1/playlist.m3u',
    '/media/posters/secret.jpg','/api/artwork/2/poster/240/aaaa','/api/hls/2/test/main.m3u8'])
    expect((await call(url,kid)).statusCode,url).toBe(403);
  const {grant}=(await call('/api/movies/1/media-grant',kid,'POST')).json();
  const link='/api/stream/1?grant='+grant;
  expect((await call(link)).statusCode).toBe(200);
  expect((await call('/api/stream/2?grant='+grant)).statusCode).toBe(403);
  await call(policy,owner,'PUT',{...rule,deny:[1]});
  expect((await call(link)).statusCode).toBe(403);
  expect((await call('/api/catalog',await select(2))).json().total).toBe(0);
  await call(policy,owner,'PUT',{...rule,allow:[2]});
  const replacement=await select(2);
  expect((await call('/api/movies/2',replacement)).statusCode).toBe(200);
  db.prepare('UPDATE movies SET size=100 WHERE id=2').run();
  expect((await call('/api/movies/2',replacement)).statusCode).toBe(403);
});

it('counts cumulative generation activity once, never seek distance or external handoffs',async()=>{
  const {call,owner,select,db}=await setup();
  const history='/api/profiles/current/history';
  await call('/api/movies/1/plays',owner,'POST',{method:'intent'});
  const generation=(await call('/api/movies/1/playback?startProgress=1',owner)).json().progressGeneration;
  db.prepare('UPDATE playback_generations SET activated_ms=activated_ms-10000').run();
  for (const playedMs of [7000,7000,5000])
    expect((await call('/api/movies/1/activity',owner,'PUT',{generation,playedMs})).statusCode).toBe(204);
  await call('/api/movies/1/progress',owner,'PUT',{positionMs:590000,durationMs:600000,order:{generation,sequence:1}});
  expect((await call(history,owner)).json()).toMatchObject({total:2,viewedMs:7000,completed:1,handoffs:1});
  expect((await call(history,await select(2))).json().total).toBe(0);
  db.prepare("UPDATE playback_history SET displaced_origin='{}' WHERE method='intent'").run();
  expect((await call(history,owner)).json().total).toBe(1);
  expect((await call(history,owner,'DELETE')).statusCode).toBe(400);
  expect((await call(history+'?confirm=true',owner,'DELETE')).statusCode).toBe(204);
  await call('/api/movies/1/activity',owner,'PUT',{generation,playedMs:7000});
  expect((await call(history,owner)).json().total).toBe(0);
  expect((await call('/api/movies/1',owner)).json().watched).toBe(true);
});

it('expires invitations, confirms once and purges queued commands on revocation',async()=>{
  const {call,owner,select}=await setup();
  const phone=await select(1),other=await select(2);
  const invite=async()=> (await call('/api/pairings',owner,'POST',{tvName:'TV'})).json();
  const confirm=(session:string,code:string)=>call('/api/pairings/confirm',session,'POST',{tvName:'TV',deviceName:'Phone',code});
  const expired=await invite();
  const clock=vi.spyOn(Date,'now').mockReturnValue(expired.expiresAtMs+1);
  expect((await confirm(phone,expired.code)).statusCode).toBe(403);
  clock.mockRestore();
  const {code}=await invite();
  expect((await confirm(other,code)).statusCode).toBe(403);
  const {id}=(await confirm(phone,code)).json();
  expect((await confirm(phone,code)).statusCode).toBe(403);
  const path='/api/remote-sessions/'+id;
  expect((await call(path+'/commands',other,'POST',{action:'stop'})).statusCode).toBe(403);
  expect((await call(path+'/commands',phone,'POST',{action:'pause'})).statusCode).toBe(204);
  expect((await call(path,owner,'DELETE')).statusCode).toBe(204);
  expect((await call('/api/remote-sessions/commands',owner)).json().commands).toEqual([]);
});

it('keeps manual corrections through a chapter refresh and rejects overlapping ranges',async()=>{
  const {call,owner,select,db}=await setup();
  const path='/api/movies/1/markers';
  const intro={kind:'intro',startMs:100,endMs:10000};
  expect((await call(path,await select(2),'PUT',{markers:[intro]})).statusCode).toBe(403);
  expect((await call(path,owner,'PUT',{markers:[intro,intro]})).statusCode).toBe(409);
  await call(path,owner,'PUT',{markers:[intro]});
  expect((await call(path+'/analyze',owner,'POST')).json()).toEqual({candidate:null});
  db.prepare('UPDATE movies SET marker_chapters=? WHERE id=1').run('{"markers":[]}');
  expect((await call(path,owner)).json().markers).toEqual([{...intro,confidence:1,source:'owner'}]);
});
