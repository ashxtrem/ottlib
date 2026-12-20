import { HouseholdPolicy } from '../services/householdPolicy.js';
import { FfmpegLocator } from '../providers/transcode/ffmpegLocator.js';
import { fakeJpeg } from '../services/frames/frameFixture.js';
import {randomUUID} from 'node:crypto';
import {fileIdentity,fileMtimeMs} from '../services/scanner/fileIdentity.js';
import {mkdirSync,lstatSync,mkdtempSync,renameSync,rmSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,it,expect,vi} from 'vitest';
import {buildApp} from '../app.js';
import {createDatabase} from '../db/db.js';
import {FolderRepository} from '../repositories/folderRepository.js';
import {DownloadedSubtitleRepository} from '../repositories/downloadedSubtitleRepository.js';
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
    utimesSync(path,1700000000,1700000000);
    const stat=lstatSync(path,{bigint:true});
    const {id}=movies.upsertScanned({folderId:folder.id,path,filename,title,year:2025,size:Number(stat.size),
      mtimeMs:fileMtimeMs(stat),fileIdentity:fileIdentity(stat),seenAt:'2026-01-01T00:00:00.000Z'});
    movies.applyMediaInfo(id,{container:'MKV',durationMs:600000,width:1920,height:1080,videoCodec:'H264',
      videoProfile:null,videoBitRate:null,hdrFormat:null});
  }
  const app=buildApp(db,root,8081,{localMaintenanceOnly});
  cleanup.push(async()=>{await app.close();db.close();rmSync(root,{recursive:true,force:true});});
  let bearer='';
  const authenticate=(token:string)=>{bearer=token;};
  const call=(url:string,session?:string,method:'GET'|'PUT'|'POST'|'DELETE'='GET',payload?:Record<string,unknown>,lan=false)=>
    app.inject({url,method,payload,headers:{...(session?{[PROFILE_SESSION_HEADER]:session}:{}),...(bearer?{authorization:'Bearer '+bearer}:{})},
      remoteAddress:lan?'192.168.1.11':'127.0.0.1'});
  const select=async(id:number)=>(await call('/api/profiles/'+id+'/select',undefined,'POST',{})).json().token as string;
  const owner=await select(1);
  expect((await call('/api/profiles',owner,'POST',{name:'Junior',color:'#e50914'})).statusCode).toBe(201);
  return {call,owner,select,db,authenticate,root};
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
  expect((await call('/api/maintenance/status',kid)).json().canMaintain).toBe(false);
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

it('withholds neighboring and downloaded subtitles from restricted profiles and grants',async()=>{
  const {call,owner,select,root,db}=await setup();
  writeFileSync(join(root,'Atlas.Unrated.en.srt'),'unrated');
  mkdirSync(join(root,'subtitles'),{recursive:true});
  const path=join(root,'subtitles','previous.srt');
  writeFileSync(path,'previous');
  new DownloadedSubtitleRepository(db).save({movie_id:1,provider:'test',remote_id:'1',language:'en',
    release_name:'Previous',format:'srt',path,sidecar_path:null,hearing_impaired:0,forced:0});
  await call('/api/profiles/1/pin',owner,'PUT',{pin:'1234'});
  await call(policy,owner,'PUT',{...rule,allow:[1]});
  const kid=await select(2);
  const {grant}=(await call('/api/movies/1/media-grant',kid,'POST')).json();
  const playback='/api/movies/1/playback';
  const {subtitles}=(await call(playback,owner)).json();
  expect(subtitles).toHaveLength(2);
  expect((await call(playback,kid)).json().subtitles).toEqual([]);
  for (const {url} of subtitles) {
    expect((await call(url,owner)).statusCode).toBe(200);
    expect((await call(url,kid)).statusCode).toBe(403);
    expect((await call(url+'?grant='+grant)).statusCode).toBe(403);
  }
});

it.each(['identity','size','mtime','unknown'])('blocks restricted delivery on stale or unverifiable %s',async change=>{
  const {call,owner,select,root,db}=await setup();
  const path=join(root,'Atlas.mp4');
  if (change==='unknown') db.exec('UPDATE movies SET file_identity=NULL WHERE id=1');
  await call('/api/profiles/1/pin',owner,'PUT',{pin:'1234'});
  await call('/api/movies/1/classification',owner,'PUT',{age:9});
  expect((await call(policy,owner,'PUT',rule)).statusCode).toBe(200);
  const kid=await select(2);
  const issue=()=>call('/api/movies/1/media-grant',kid,'POST');
  if (change!=='unknown') {
    expect((await call('/api/movies/1/playback',kid)).statusCode).toBe(200);
    const {grant}=(await issue()).json();
    const link='/api/stream/1?grant='+grant;
    expect((await call(link)).body).toBe('sample');
    if (change==='identity') {
      renameSync(path,path+'.old');
      writeFileSync(path,'adults');
    }
    if (change==='size') writeFileSync(path,'longer sample');
    utimesSync(path,1700000000,change==='mtime'?1700000001:1700000000);
    expect((await call(link)).statusCode).toBe(403);
    expect((await call('/api/movies/1/frame?t=1&grant='+grant)).statusCode).toBe(403);
  }
  expect((await issue()).statusCode).toBe(403);
  for (const url of ['/api/movies/1/playback?startProgress=1','/api/stream/1','/api/movies/1/subtitles/0',
    '/api/movies/1/frame?t=1','/api/hls/1/test/main.m3u8'])
    expect((await call(url,kid)).statusCode,url).toBe(403);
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
  expect((await call('/api/movies/1/activity',owner,'PUT',{generation,playedMs:9000})).statusCode).toBe(409);
  await call('/api/movies/1/progress',owner,'PUT',{positionMs:50000,durationMs:600000,order:{generation,sequence:2}});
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
  expect((await call(path+'/commands',other,'POST',{action:'stop',commandId:randomUUID()})).statusCode).toBe(403);
  const pause={action:'pause',commandId:randomUUID()};
  expect((await call(path+'/commands',phone,'POST',pause)).statusCode).toBe(204);
  expect((await call('/api/remote-sessions/commands',owner)).json().commands).toEqual([{action:'pause'}]);
  expect((await call(path+'/commands',phone,'POST',pause)).statusCode).toBe(409);
  expect((await call(path+'/commands',phone,'POST',{action:'pause'})).statusCode).toBe(400);
  const fixed=vi.spyOn(Date,'now').mockReturnValue(Date.now()+2000);
  for(let i=0;i<10;i++) expect((await call(path+'/commands',phone,'POST',{...pause,commandId:randomUUID()})).statusCode).toBe(204);
  expect((await call(path+'/commands',phone,'POST',{...pause,commandId:randomUUID()})).statusCode).toBe(429);
  fixed.mockRestore();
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

it('invalidates media, pending invitations and paired remotes on every access PIN transition',async()=>{
  const {call,owner,select,authenticate}=await setup();
  await call('/api/profiles/1/pin',owner,'PUT',{pin:'1234'});
  await call(policy,owner,'PUT',{...rule,allow:[1]});
  const tv=await select(2),phone=await select(2);
  let currentPin:string|undefined;
  for (const newPin of ['4578','2839',undefined]) {
    const {grant}=(await call('/api/movies/1/media-grant',tv,'POST')).json();
    const url='/api/stream/1?grant='+grant;
    expect((await call(url)).statusCode).toBe(200);
    const invite=async()=> (await call('/api/pairings',tv,'POST',{tvName:'Kids'})).json().code;
    const pair=(code:string)=>call('/api/pairings/confirm',phone,'POST',{code,tvName:'Kids',deviceName:'Phone'});
    const {id}=(await pair(await invite())).json();
    const pending=await invite();
    expect((await call('/api/remote-sessions',tv)).json().devices[0].id).toBe(id);
    const change=newPin ? await call('/api/auth/pin',owner,'PUT',{currentPin,newPin})
      : await call('/api/auth/pin/remove',owner,'POST',{currentPin});
    expect(change.statusCode).toBeLessThan(300);
    authenticate('');
    if (newPin) authenticate((await call('/api/auth/login',undefined,'POST',{pin:newPin})).json().token);
    currentPin=newPin;
    expect((await call(url)).statusCode).toBe(403);
    expect((await call('/api/remote-sessions',tv)).json().devices).toEqual([]);
    expect((await pair(pending)).statusCode).toBe(403);
    expect((await call('/api/capabilities',tv)).json().features.accessPin).toBe(newPin?1:undefined);
  }
});

it('refuses activity after terminal completion and ignores late ordered history after clear',async()=>{
  const {call,owner,db}=await setup();
  const start=async()=>{
    const {progressGeneration}=(await call('/api/movies/1/playback?startProgress=1',owner)).json();
    db.prepare('UPDATE playback_generations SET activated_ms=activated_ms-10000').run();
    return progressGeneration;
  };
  const report=(generation:string)=>call('/api/movies/1/activity',owner,'PUT',{generation,playedMs:5000});
  const finish=(generation:string)=>call('/api/movies/1/complete',owner,'POST',{order:{generation,sequence:1}});
  const history='/api/profiles/current/history';
  const first=await start();
  expect((await finish(first)).statusCode).toBe(200);
  expect((await report(first)).statusCode).toBe(409);
  expect((await call(history,owner)).json().viewedMs).toBe(0);
  const active=await start();
  await call(history+'?confirm=true',owner,'DELETE');
  expect((await report(active)).statusCode).toBe(409);
  expect((await finish(active)).statusCode).toBe(200);
  expect((await call(history,owner)).json().total).toBe(0);
  expect((await report(await start())).statusCode).toBe(204);
  expect((await call(history,owner)).json().viewedMs).toBe(5000);
});

it('keeps the last five seconds after a bounded credits chapter and declines ambiguous legacy skips',async()=>{
  const {call,owner,db}=await setup();
  db.prepare("UPDATE movies SET metadata_media_type='tv',duration_ms=100000 WHERE id=1").run();
  const ranges={markers:[{kind:'credits',startMs:80000,endMs:95000}]};
  const playback=async()=> (await call('/api/movies/1/playback',owner)).json();
  for(const markers of [ranges,{markers:[]}]) {
    db.prepare("UPDATE movies SET marker_chapters=?,credits_chapter_ms=80000,credits_status='done' WHERE id=1")
      .run(JSON.stringify(markers));
    expect(await playback()).toMatchObject({credits:null,autoSkipCredits:false});
    expect((await call('/api/movies/1/markers',owner)).json()).toMatchObject(markers);
  }
  await call('/api/movies/1/markers',owner,'PUT',ranges);
  expect(await playback()).toMatchObject({credits:null,autoSkipCredits:false});
});

it('returns only authorized exact timeline peers and includes the requested file',async()=>{
  const {call,owner,db,select}=await setup();
  await call('/api/profiles/1/pin',owner,'PUT',{pin:'1234'});
  await call(policy,owner,'PUT',{...rule,allow:[1]});
  const kid=await select(2);
  expect((await call('/api/capabilities',kid)).json().features.fileLookup).toBe(1);
  expect((await call('/api/catalog/file/1',owner)).json().peerMovieIds).toEqual([1]);
  db.prepare("UPDATE catalog_files SET timeline='verified' WHERE movie_id IN (1,2)").run();
  expect((await call('/api/catalog/file/1',owner)).json().peerMovieIds).toEqual([1,2]);
  expect((await call('/api/catalog/file/1',kid)).json().peerMovieIds).toEqual([1]);
  expect((await call('/api/maintenance/status',kid)).json().canMaintain).toBe(false);
});

it('rechecks expiring grants before sending artwork and protects warm hits after replacement', async () => {
  const {call,owner,select,root} = await setup();
  await call('/api/profiles/1/pin',owner,'PUT',{pin:'1234'});
  await call(policy,owner,'PUT',{...rule,allow:[1]});
  const kid = await select(2);
  const url = (await call('/api/catalog',kid)).json().items[0].artwork.fallback480;
  const { grant, expiresAtMs } = (await call('/api/movies/1/media-grant',kid,'POST')).json();
  const run = vi.fn(async (args:string[]) => {
    writeFileSync(args.at(-1)!,fakeJpeg);
    vi.spyOn(Date,'now').mockReturnValue(expiresAtMs + 1);
    return {code:0,stdout:'',stderr:''};
  });
  vi.spyOn(FfmpegLocator.prototype,'locate').mockResolvedValue({
    path:'test',version:'test',encoders:new Set(),filters:new Set(),run
  });
  expect((await call(url+'?grant='+grant)).statusCode).toBe(404);
  expect(run).toHaveBeenCalledOnce();
  expect((await call(url,kid)).statusCode).toBe(200);
  expect((await call(url,kid)).statusCode).toBe(200);
  expect(run).toHaveBeenCalledTimes(2);
  writeFileSync(join(root,'Atlas.mp4'),'different content');
  expect((await call(url,kid)).statusCode).toBe(403);
});

it('distinguishes unavailable encoding from transient artwork errors', async () => {
  const {call,owner} = await setup();
  const url = (await call('/api/catalog',owner)).json().items[0].artwork.fallback480;
  const locate = vi.spyOn(FfmpegLocator.prototype,'locate').mockResolvedValue(null);
  expect((await call(url,owner)).statusCode).toBe(404);
  locate.mockRejectedValue(new Error('temporarily unavailable'));
  const busy = await call(url,owner);
  expect(busy.statusCode).toBe(503);
  expect(busy.headers['retry-after']).toBe('1');
  expect(busy.json()).toEqual({error:'BUSY'});
});

it('keeps the last restricted cache lookup before bearer validation, even on a grant-only request', async () => {
  const {call,owner,select,authenticate} = await setup();
  await call('/api/profiles/1/pin',owner,'PUT',{pin:'1234'});
  await call(policy,owner,'PUT',{...rule,allow:[1]});
  const {token} = (await call('/api/auth/pin',owner,'PUT',{newPin:'3841'})).json();
  authenticate(token);
  const kid = await select(2);
  const url = (await call('/api/catalog',kid)).json().items[0].artwork.fallback480;
  const {grant} = (await call('/api/movies/1/media-grant',kid,'POST')).json();
  const link = url + '?grant=' + grant;
  vi.spyOn(FfmpegLocator.prototype,'locate').mockResolvedValue({
    path:'test', version:'test', encoders:new Set(), filters:new Set(),
    run:async args => {
      writeFileSync(args.at(-1)!,fakeJpeg);
      return {code:0,stdout:'',stderr:''};
    }
  });
  expect((await call(link)).statusCode).toBe(200);
  const verify = HouseholdPolicy.prototype.verifiedMedia;
  const lookups = vi.spyOn(HouseholdPolicy.prototype,'verifiedMedia');
  expect((await call(link)).statusCode).toBe(200);
  // Request authorization, cache selection, final version check. No fourth lookup in onSend.
  expect(lookups).toHaveBeenCalledTimes(3);
  lookups.mockClear();
  lookups.mockImplementation(async function(this: HouseholdPolicy, id) {
    const media = await verify.call(this,id);
    if (lookups.mock.calls.length === 3) await call('/api/auth/logout',undefined,'POST');
    return media;
  });
  expect((await call(link)).statusCode).toBe(404);
  expect((await call(link)).statusCode).toBe(401);
});
