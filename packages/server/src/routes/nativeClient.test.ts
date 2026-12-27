import * as household from '@ottlib/shared/household';
import * as ask from '@ottlib/shared/ask';
import { ProviderError, type RecommendationProvider } from '../providers/recommendations/RecommendationProvider.js';
import * as catalog from '@ottlib/shared/catalog';
import { fileIdentity, fileMtimeMs } from '../services/scanner/fileIdentity.js';
import { lstatSync } from 'node:fs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_SESSION_HEADER, authStatusSchema, autoSkipDefaultsSchema, findHandoffResultSchema,profileMeSchema, profileSelectResultSchema, profileSummarySchema, recommendationSchema, titleSuggestionSchema, unownedTitleSchema, manualMatchCandidateSchema, matchCandidateSchema, movieCollectionSchema, movieFilterOptionsSchema, movieListItemSchema, movieListPageSchema, movieSchema, pinLoginResultSchema, playbackProgressResultSchema, playbackSourceSchema, scanRunSchema, serverInfoSchema, shelfDetailSchema, shelfSummarySchema } from '@ottlib/shared';
import * as metadataProviders from '../providers/metadata/metadataProviders.js';
import type { MetadataProvider } from '../providers/metadata/MetadataProvider.js';
import * as ratingsProviders from '../providers/metadata/ratingsProviders.js';
import { subtitleDownloadResponseSchema, subtitleOptionsSchema, subtitleSearchResponseSchema } from '@ottlib/shared/subtitles';
import { OpensubtitlesProvider } from '../providers/subtitles/opensubtitlesProvider.js';
import { buildApp, type AppOverrides } from '../app.js';
import { SessionBusyError, type HlsSessionOpener } from '../services/hls/sessionOpener.js';
import { createDatabase } from '../db/db.js';
import { MediaTrackRepository } from '../repositories/mediaTrackRepository.js';
import { MovieExtrasRepository } from '../repositories/movieExtrasRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { ScanRunRepository } from '../repositories/scanRunRepository.js';
import { SettingRepository } from '../repositories/settingRepository.js';
import { PosterCacheService } from '../services/posterCacheService.js';

// Endpoints used by the native (Android TV) client. Responses are written to /contract/fixtures, which the
// Kotlin tests decode strictly — a shape change here fails there. Refresh fixtures with `npx vitest run -u`.
const fixturesPath = '../../../../contract/fixtures';
const device = '3f1c2a52-8a3b-4f0e-9a51-2d6f0f5d9c11';
const headers = { 'x-device-id': device };
const directories: string[] = [];

function fixture(overrides: AppOverrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'ottlib-native-client-')); directories.push(directory);
  const media = join(directory, 'media'); const db = createDatabase(join(directory, 'data'));
  db.prepare('INSERT INTO folders (path) VALUES (?)').run(media);
  const moviePath = join(media, 'Arrival.2016.2160p.mkv'); const otherPath = join(media, 'Home.Video.mp4');
  mkdirSync(media, { recursive: true });
  writeFileSync(moviePath, 'x'.repeat(1_000)); writeFileSync(otherPath, 'y'.repeat(10));
  writeFileSync(join(media, 'Arrival.2016.eng.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHello\n');
  writeFileSync(join(media, 'Arrival.2016.hin.sub'), 'unsupported for side-loading');
  const movies = new MovieRepository(db);
  movies.upsertScanned({ folderId: 1, path: moviePath, filename: 'Arrival.2016.2160p.mkv', title: 'Arrival', year: 2016, size: 1_000, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z' });
  movies.upsertScanned({ folderId: 1, path: otherPath, filename: 'Home.Video.mp4', title: 'Home Video', year: null, size: 10, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z' });
  movies.applyMetadata(1, { source: 'tmdb', providerId: '329865', mediaType: 'movie', title: 'Arrival', year: 2016, overview: 'A linguist is recruited to talk to visitors.', posterFile: 'arrival.jpg', backdropFile: 'arrival-backdrop.jpg', genres: ['Drama', 'Science Fiction'], cast: ['Amy Adams', 'Jeremy Renner'], rating: 7.6, runtime: 116, imdbId: 'tt2543164' });
  movies.markUnmatched(2);
  const extras = new MovieExtrasRepository(db);
  extras.applyExtras(1, { castMembers: [{ name: 'Amy Adams', photoUrl: '/media/people/tmdb-person-amy.jpg' }, { name: 'Jeremy Renner', photoUrl: null }], logoFile: 'tmdb-logo-arrival.png', collection: { id: 1234, name: 'Arrival Collection' }, trailerKey: 'tNZfcqGEmnQ' });
  extras.applyRatings(1, [{ source: 'imdb', value: 7.9, max: 10 }, { source: 'rottenTomatoes', value: 94, max: 100 }, { source: 'metacritic', value: 81, max: 100 }]);
  db.prepare("UPDATE movies SET added_at = datetime('now', '-30 days') WHERE id = 1").run(); // the first import; the unwatched Home Video added after it is 'new'
  movies.applyMediaInfo(1, { container: 'MKV', durationMs: 6_960_000, width: 3840, height: 2160, videoCodec: 'HEVC', videoProfile: 'Main 10', videoBitRate: 40_000_000, hdrFormat: 'HDR10' });
  movies.applyPictureArea(1, { x: 0, y: 270, width: 3840, height: 1620 }, 'done');
  new MediaTrackRepository(db).replaceForMovie(1, [
    { type: 'audio', source: 'embedded', order: 1, language: 'eng', title: 'Surround 5.1', codec: 'E-AC-3', channels: 6, channelLayout: '5.1(side)', isDefault: true, isForced: false, isHearingImpaired: false },
    { type: 'subtitle', source: 'embedded', order: 2, language: 'eng', title: null, codec: 'PGS', channels: null, channelLayout: null, isDefault: false, isForced: false, isHearingImpaired: false }
  ]);
  return { app: buildApp(db, join(directory, 'data'), 8081, overrides), db, media };
}

/** Replace values that vary per run (timestamps, temp paths, host details) so fixtures are stable. */
function stable(value: unknown, media: string): unknown {
  return JSON.parse(JSON.stringify(value, (key, field) => {
    if (['catalogueRevision','policyRevision','revision'].includes(key) && typeof field==='string') return 'revision';
    if (key==='id' && typeof field==='string' && field.startsWith('filter-')) return 'filter-example';
    if (key==='titleId') return '00000000-0000-4000-8000-000000000001';
    if (key==='expiresAtMs') return 1800000000000;
    if (['key','seriesId','editionId','installationId','dataEpoch','id'].includes(key) && typeof field==='string') {
      return field.replace(/^[0-9a-f-]{32,36}/,'00000000-0000-4000-8000-000000000001');
    }
    if (['addedAt', 'createdAt', 'updatedAt'].includes(key)) return '2026-01-01T00:00:00.000Z';
    if (key === 'token' && typeof field === 'string') return 'session-token';
    if (key === 'progressGeneration' && typeof field === 'string') return 'f4531855-5e2f-4272-92e9-45a3160c0425';
    if (['startedAt', 'finishedAt'].includes(key) && typeof field === 'string') return '2026-01-01 00:00:00';
    if (key === 'filePath' && typeof field === 'string') return field.replace(media, 'D:\\Movies').replaceAll('/', '\\');
    return field;
  }));
}

async function snapshot(name: string, value: unknown, media: string): Promise<void> {
  await expect(`${JSON.stringify(stable(value, media), null, 2)}\n`).toMatchFileSnapshot(`${fixturesPath}/${name}.json`);
}

afterEach(() => {
  vi.restoreAllMocks();
  directories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true }));
});

describe('native client endpoints', () => {
  it('publishes Ask settings, streamed recommendations and profile data', async () => {
    const model = (id: string, isDefault: boolean) => ({ id, name: id, isDefault, efforts: ['low'], defaultEffort: 'low' });
    let retired = false;
    const provider: RecommendationProvider = {
      id: 'codex',
      async probe() { return { id: 'codex', version: '0.177.4', state: 'ready',
        models: retired ? [model('example', true)] : [model('example', true), model('old', false)] }; },
      async *stream(input) {
        if (input.model === 'old') { retired = true; throw new ProviderError('model_unavailable'); }
        yield '{"type":"criteria"}\n{"type":"library","ref":"c1","why":"A thoughtful first contact story."}\n';
        yield '{"type":"discover","title":"Contact","year":1997,"mediaType":"movie","why":"Another science mystery."}\n';
        yield '{"type":"memory","changes":[{"op":"add","field":"likes","value":"science fiction","source":"explicit"}]}';
      }
    };
    const { app, db, media } = fixture({ askProviders: [provider] });
    const ids = new Map<string, string>();
    const save = (name: string, response: unknown) => snapshot('ask-' + name, JSON.parse(JSON.stringify(response, (key, value) => {
      if (key === 'createdAtMs') return 1780000000000;
      if (!['runId', 'pickId', 'conversationId'].includes(key)) return value;
      if (!ids.has(value)) ids.set(value, '00000000-0000-4000-8000-00000000000' + (ids.size + 2));
      return ids.get(value);
    })), media);
    try {
      vi.spyOn(metadataProviders, 'createMetadataProviders').mockReturnValue([{
        name: 'tmdb', searchCandidates: async () => [], getDetails: async () => null,
        identifyReleased: async () => ({ id: '686', mediaType: 'movie', title: 'Contact', releaseDate: '1997-07-11',
          role: null, posterUrl: null, rating: 7.4 })
      }]);
      const call = async (path: string, method: 'GET' | 'PUT' | 'POST' = 'GET', payload?: Record<string, unknown>) => {
        const result = await app.inject({ method, url: '/api/ask/' + path, headers, payload });
        expect(result.statusCode, result.body).toBeLessThan(300);
        return result.json();
      };
      await save('provider', ask.askProviderInfoSchema.parse(await call('providers/codex/probe', 'POST')));
      const settings = { ...(await call('settings')).settings, enabled: true, model: 'old' };
      await save('settings', ask.askSettingsResponseSchema.parse(await call('settings', 'PUT', settings)));
      await save('status', ask.askStatusSchema.parse(await call('status')));
      const run = ask.askRunSchema.parse(await call('runs', 'POST', { requestId: device, text: 'I love science fiction.',
        scopes: ['library', 'discover'], private: false, unwatched: false }));
      await save('run', run);
      const events = await app.inject({ url: '/api/ask/runs/' + run.runId + '/events?after=0', headers });
      const records = events.body.trim().split('\n').filter(Boolean).map(line => ask.askEventSchema.parse(JSON.parse(line)));
      expect(records.at(-1)).toMatchObject({ outcome: 'complete', libraryCount: 1, discoverCount: 1 });
      await save('events', records);
      await save('memory', ask.askMemorySchema.parse(await call('memory')));
      await save('preferences', ask.askPreferencesSchema.parse(await call('preferences')));
      const history = ask.askHistorySchema.parse(await call('history'));
      await save('history', history);
      await save('detail', ask.askHistoryDetailSchema.parse(await call('history/' + history.entries[0].id)));
    } finally { await app.close(); db.close(); }
  });

  it('publishes opt-in household fixtures',async()=>{
    for (const flag of ['KIDS','HISTORY','PAIRING','MARKERS']) vi.stubEnv('OTTLIB_'+flag,'1');
    const {app,db,media}=fixture();
    try {
      const call=async(method:'GET'|'PUT'|'POST',path:string,token?:string,payload?:Record<string,unknown>)=>{
        const response=await app.inject({method,url:'/api/'+path,headers:token?{[PROFILE_SESSION_HEADER]:token}:{},payload});
        expect(response.statusCode,path).toBeLessThan(300);
        return response.json();
      };
      const tv=(await call('POST','profiles/1/select')).token;
      const phone=(await call('POST','profiles/1/select')).token;
      await call('POST','movies/1/plays',tv,{method:'intent'});
      await snapshot('history',household.historySchema.parse(await call('GET','profiles/current/history',tv)),media);
      const ranges={markers:[{kind:'intro',startMs:3000,endMs:60000}]};
      await snapshot('markers',household.markersSchema.parse(await call('PUT','movies/1/markers',tv,ranges)),media);
      const invitation=household.invitationSchema.parse(await call('POST','pairings',tv,{tvName:'Living room'}));
      await snapshot('pairing',{...invitation,code:'a'.repeat(32)},media);
      const grant=await call('POST','pairings/confirm',phone,{...invitation,deviceName:'Phone'});
      await snapshot('remote-devices',household.remoteDevicesSchema.parse(await call('GET','remote-sessions',tv)),media);
      const sent=await app.inject({method:'POST',url:'/api/remote-sessions/'+grant.id+'/commands',
        headers:{[PROFILE_SESSION_HEADER]:phone},payload:{action:'pause',commandId:'f4531855-5e2f-4272-92e9-45a3160c0425'}});
      expect(sent.statusCode).toBe(204);
      await snapshot('remote-commands',household.remoteCommandsSchema.parse(await call('GET','remote-sessions/commands',tv)),media);
      await call('PUT','profiles/1/pin',tv,{pin:'1245'});
      await call('POST','profiles',tv,{name:'Junior',color:'#e50914'});
      const rule=await call('PUT','profiles/2/policy',tv,{ceiling:12,allowUnrated:false,allow:[1],deny:[]});
      await snapshot('policy',household.policySchema.parse(rule),media);
      const access=household.mediaGrantSchema.parse(await call('POST','movies/1/media-grant',tv));
      await snapshot('media-grant',{...access,grant:'b'.repeat(32)},media);
    } finally {vi.unstubAllEnvs();await app.close();db.close();}
  });

  it('publishes scoped catalogue, personal data and maintenance fixtures',async()=>{
    const {app,db,media}=fixture();
    try {
      const read=async(url:string)=>(await app.inject({url:'/api/'+url,headers})).json();
      await snapshot('capabilities',catalog.capabilitiesSchema.parse(await read('capabilities')),media);
      await snapshot('maintenance-status',await read('maintenance/status'),media);
      const page=catalog.browsePageSchema.parse(await read('catalog?kind=movie'));
      await snapshot('catalog',page,media);
      await snapshot('catalog-file',catalog.catalogFileSchema.parse(await read('catalog/file/1')),media);
      const key=page.items[0].key;
      await snapshot('title-detail',catalog.titleDetailSchema.parse(await read('titles/'+key)),media);
      const added=await app.inject({method:'PUT',url:'/api/profiles/current/list/'+key,headers});
      await snapshot('membership',catalog.membershipSchema.parse(added.json()),media);
      await snapshot('preferences',catalog.preferencesSchema.parse(await read('profiles/current/preferences')),media);
      await app.inject({method:'POST',url:'/api/profiles/current/filters',headers,payload:{name:'Drama',rules:{genre:'Drama'}}});
      const filters=catalog.savedFilterSchema.array().parse(await read('profiles/current/filters'));
      await snapshot('filters',filters,media);
      await snapshot('home',catalog.homeSchema.parse(await read('home')),media);

      const movies=new MovieRepository(db);
      const path=join(media,'Second.mkv');
      writeFileSync(path,'x'.repeat(1000));
      const details=lstatSync(path,{bigint:true});
      movies.upsertScanned({folderId:1,path,filename:'Second.mkv',title:'Arrival',year:2016,size:1000,
        mtimeMs:fileMtimeMs(details),fileIdentity:fileIdentity(details),seenAt:'2026-01-01T00:00:00.000Z'});
      movies.applyMetadata(3,{source:'tmdb',providerId:'329865',mediaType:'movie',title:'Arrival',year:2016,overview:null,
        posterFile:null,backdropFile:null,genres:[],cast:[],rating:null,runtime:116,imdbId:'tt2543164'});
      const first=lstatSync(join(media,'Arrival.2016.2160p.mkv'),{bigint:true});
      db.prepare('UPDATE movies SET mtime_ms=?,file_identity=? WHERE id=1').run(fileMtimeMs(first),fileIdentity(first));
      db.prepare("UPDATE movies SET media_probe_status='completed',duration_ms=6960000 WHERE id=3").run();
      const review=await read('catalog/review');
      const confirm=await app.inject({method:'POST',url:'/api/catalog/identity',headers,
        payload:{movieId:3,targetId:1,action:'timeline',expectedRevision:review.revision,confirmed:true}});
      expect(confirm.statusCode).toBe(200);
      await snapshot('duplicate-comparison',await read('movies/1/duplicates?comparison=details'),media);
      const removed=await app.inject({method:'DELETE',url:'/api/movies/3/file?comparison=details',headers,payload:{confirmed:true}});
      expect(removed.statusCode).toBe(200);
      await snapshot('delete-copy',removed.json(),media);
    } finally {await app.close();db.close();}
  });

  it('searches and applies a single episode match while preserving personal state', async () => {
    const { app, db, media } = fixture();
    const candidate = { id: '42', title: 'Example Show', year: 2024, score: 0.9, mediaType: 'tv' as const, season: 3, episode: 7 };
    const provider: MetadataProvider = {
      name: 'tmdb', searchCandidates: vi.fn().mockResolvedValue([candidate]), getByImdbId: vi.fn().mockResolvedValue(candidate),
      getDetails: vi.fn().mockResolvedValue({ providerId: '42', title: 'Example Show', year: 2024, overview: 'Show overview', posterUrl: null, backdropUrl: null, genres: ['Drama'], cast: [], rating: 8, runtime: 45, imdbId: 'tt1234567' }),
      getEpisodeDetails: vi.fn().mockResolvedValue({ title: 'The correct episode', overview: 'Episode overview', stillUrl: null, rating: 9 }),
    };
    vi.spyOn(metadataProviders, 'createMetadataProviders').mockReturnValue([provider]);
    try {
      const untouched = (await app.inject({ method: 'GET', url: '/api/movies/1', headers })).json();
      await app.inject({ method: 'PATCH', url: '/api/movies/2', payload: { titleOverride: 'My episode' } });
      await app.inject({ method: 'PUT', url: '/api/movies/2/progress', headers, payload: { positionMs: 120_000, durationMs: 2_700_000 } });
      const searched = await app.inject({ method: 'POST', url: '/api/movies/2/rematch', payload: { title: 'Example Show' } });
      expect(searched.statusCode).toBe(200);
      const results = manualMatchCandidateSchema.array().parse(searched.json());
      await snapshot('metadata-search-results', results, media);
      expect((await app.inject({ method: 'GET', url: '/api/movies/2/candidates' })).json()).toEqual([]);
      const lookedUp = await app.inject({ method: 'POST', url: '/api/movies/2/candidates/from-imdb', payload: { imdbId: 'tt1234567' } });
      expect(lookedUp.statusCode).toBe(200);
      const suggestions = matchCandidateSchema.array().parse((await app.inject({ method: 'GET', url: '/api/movies/2/candidates' })).json());
      await snapshot('metadata-candidates', suggestions, media);
      const invalid = await app.inject({ method: 'POST', url: '/api/movies/2/manual-candidates/accept', payload: { candidate: { provider: 'tmdb', providerId: '42', mediaType: 'tv' } } });
      expect(invalid.statusCode).toBe(400);
      const accepted = await app.inject({ method: 'POST', url: '/api/movies/2/manual-candidates/accept', headers, payload: { candidate: { provider: 'tmdb', providerId: '42', mediaType: 'tv' }, season: 3, episode: 7 } });
      expect(accepted.statusCode).toBe(200);
      expect(movieSchema.parse(accepted.json())).toMatchObject({ id: 2, title: 'My episode', titleOverride: 'My episode', metadataStatus: 'matched', season: 3, episode: 7, resumePositionMs: 120_000, watched: false });
      expect((await app.inject({ method: 'GET', url: '/api/movies/1', headers })).json()).toEqual(untouched);
    } finally { await app.close(); db.close(); }
  });

  it('refreshes only the requested title and refuses to join another metadata run', async () => {
    const { app, db, media } = fixture();
    const provider: MetadataProvider = {
      name: 'tmdb', searchCandidates: vi.fn(),
      getDetails: vi.fn().mockResolvedValue({ providerId: '329865', title: 'Arrival', year: 2016, overview: 'Updated overview', posterUrl: null, backdropUrl: null, genres: ['Drama'], cast: ['Amy Adams'], rating: 8, runtime: 116, imdbId: 'tt2543164' }),
    };
    vi.spyOn(metadataProviders, 'createMetadataProviders').mockReturnValue([provider]);
    try {
      const untouched = (await app.inject({ method: 'GET', url: '/api/movies/2', headers })).json();
      const idle = (await app.inject({ method: 'GET', url: '/api/movies/metadata-refresh/status' })).json();
      await snapshot('metadata-refresh-idle', idle, media);
      await app.inject({ method: 'PATCH', url: '/api/movies/1', payload: { titleOverride: 'My Arrival' } });
      await app.inject({ method: 'PUT', url: '/api/movies/1/watch-state', headers, payload: { watched: true } });
      const started = await app.inject({ method: 'POST', url: '/api/movies/metadata-refresh', payload: { movieIds: [1] } });
      expect(started.statusCode).toBe(200);
      await vi.waitFor(async () => {
        const completed = scanRunSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/metadata-refresh/status' })).json());
        expect(completed).toMatchObject({ status: 'completed', filesFound: 1, filesProcessed: 1, titlesAdded: 1 });
      });
      await snapshot('metadata-refresh-completed', scanRunSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/metadata-refresh/status' })).json()), media);
      expect((await app.inject({ method: 'GET', url: '/api/movies/1', headers })).json()).toMatchObject({ title: 'My Arrival', watched: true, overview: 'Updated overview' });
      expect((await app.inject({ method: 'GET', url: '/api/movies/2', headers })).json()).toEqual(untouched);
      const active = new ScanRunRepository(db).create('metadata-refresh');
      const conflict = await app.inject({ method: 'POST', url: '/api/movies/metadata-refresh', payload: { movieIds: [2] } });
      expect(conflict.statusCode).toBe(409);
      expect(scanRunSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/metadata-refresh/status' })).json()).id).toBe(active.id);
      expect(provider.getDetails).toHaveBeenCalledTimes(1);
    } finally { await app.close(); db.close(); }
  });

  it('searches, saves, and serves downloaded subtitles across clients', async () => {
    const { app, db, media } = fixture();
    const search = vi.spyOn(OpensubtitlesProvider.prototype, 'search').mockResolvedValue([{
      provider: 'OpenSubtitles', remoteId: '12345', language: 'en', releaseName: 'Arrival.2016.WEB-DL',
      format: 'srt', hearingImpaired: true, forced: false, hashMatch: false, downloads: 120, score: 0,
    }]);
    const download = vi.spyOn(OpensubtitlesProvider.prototype, 'download').mockResolvedValue({ bytes: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nDownloaded subtitle\n'), filename: 'Arrival.srt' });
    try {
      const options = subtitleOptionsSchema.parse((await app.inject({ method: 'GET', url: '/api/subtitles/options' })).json());
      await snapshot('subtitle-options', options, media);
      expect((await app.inject({ method: 'POST', url: '/api/movies/1/subtitles/search', payload: { mode: 'manual', languages: ['en'] } })).statusCode).toBe(400);
      await app.inject({ method: 'PUT', url: '/api/settings', payload: { opensubtitlesApiKey: 'secret-api-key' } });
      const response = await app.inject({ method: 'POST', url: '/api/movies/1/subtitles/search', payload: { languages: ['en'] } });
      expect(response.statusCode).toBe(200);
      const found = subtitleSearchResponseSchema.parse(response.json());
      expect(search).toHaveBeenCalledWith(expect.objectContaining({ imdbId: 'tt2543164', filename: 'Arrival.2016.2160p.mkv', languages: ['en'] }));
      await snapshot('subtitle-search', { ...found, results: found.results.map(result => ({ ...result, id: 'subtitle-result' })) }, media);
      expect((await app.inject({ method: 'POST', url: '/api/movies/2/subtitles/download', payload: { resultId: found.results[0].id } })).statusCode).toBe(400);
      const payload = { resultId: found.results[0].id };
      const [first, second] = await Promise.all([app.inject({ method: 'POST', url: '/api/movies/1/subtitles/download', payload }), app.inject({ method: 'POST', url: '/api/movies/1/subtitles/download', payload })]);
      expect(first.statusCode).toBe(200); expect(second.statusCode).toBe(200); expect(download).toHaveBeenCalledTimes(1);
      const saved = subtitleDownloadResponseSchema.parse(first.json());
      await snapshot('subtitle-download', saved, media);
      const reused = subtitleDownloadResponseSchema.parse((await app.inject({ method: 'POST', url: '/api/movies/1/subtitles/download', payload })).json());
      expect(reused.reused).toBe(true); expect(download).toHaveBeenCalledTimes(1);
      const playback = playbackSourceSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1/playback', headers })).json());
      expect(playback.subtitles).toHaveLength(2); // The copied sidecar is deduplicated against managed storage.
      expect(playback.subtitles).toContainEqual(saved.subtitle);
      expect((await app.inject({ method: 'GET', url: saved.subtitle.url })).body).toContain('Downloaded subtitle');
      expect((await app.inject({ method: 'GET', url: saved.subtitle.url.replace('/movies/1/', '/movies/2/') })).statusCode).toBe(404);
      await app.inject({ method: 'PUT', url: '/api/auth/pin', payload: { newPin: '2468' } });
      expect((await app.inject({ method: 'POST', url: '/api/movies/1/subtitles/search', payload: { languages: ['en'] } })).statusCode).toBe(401);
      const login = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { pin: '2468' } })).json();
      const keyed = playbackSourceSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1/playback', headers: { ...headers, authorization: `Bearer ${login.token}` } })).json()).subtitles.find(subtitle => subtitle.url.includes('/1000001'))!;
      expect((await app.inject({ method: 'GET', url: keyed.url })).statusCode).toBe(200);
      const browser = await app.inject({ method: 'GET', url: `${keyed.url}&format=vtt` });
      expect(browser.statusCode).toBe(200);
      expect(browser.headers['content-type']).toMatch(/^text\/vtt/);
      expect(browser.body).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nDownloaded subtitle\n');
      expect((await app.inject({ method: 'GET', url: keyed.url.replace('/movies/1/', '/movies/2/') })).statusCode).toBe(401);
    } finally { await app.close(); db.close(); }
  });
  it('offers a next episode and queues it when playback completes', async () => {
    const { app, db, media } = fixture();
    try {
      const movies = new MovieRepository(db);
      for (const id of [3, 4]) {
        movies.upsertScanned({ folderId: 1, path: join(media, `${id}.mkv`), filename: `${id}.mkv`, title: 'Dragon Ball Z', year: 1989, size: 1, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z' });
        movies.applyMetadata(id, { source: 'tmdb', providerId: '12971', mediaType: 'tv', season: 1, episode: id - 2, title: `Dragon Ball Z · S1E${id - 2}`, year: 1989, overview: null, posterFile: null, backdropFile: null, genres: ['Animation'], cast: [], rating: null, runtime: 24, imdbId: null });
      }
      // No x-device-id is fine (the only profile is used); a malformed one is still refused.
      expect((await app.inject({ method: 'GET', url: '/api/movies/3/next' })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/movies/3/next', headers: { 'x-device-id': 'not-a-uuid' } })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/api/movies/999/next', headers })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/api/movies/3/next?shelfId=bad', headers })).statusCode).toBe(400);
      const next = await app.inject({ method: 'GET', url: '/api/movies/3/next', headers });
      expect(next.statusCode).toBe(200);
      await snapshot('next-episode', movieSchema.parse(next.json()), media);
      const read=async(url:string)=>(await app.inject({url:'/api/'+url,headers})).json();
      await snapshot('next-decision',catalog.nextDecisionSchema.parse(await read('movies/3/next?decision=details&intent=series')),media);
      const show=catalog.browsePageSchema.parse(await read('catalog?kind=series')).items[0];
      const detail=catalog.titleDetailSchema.parse(await read('series/'+show.key));
      await snapshot('series-detail',detail,media);
      const season=detail.seasons[0];
      await snapshot('season',catalog.browsePageSchema.parse(await read('series/'+show.key+'/seasons/'+season.id)),media);
      const marked=await app.inject({method:'PUT',headers,url:'/api/seasons/'+season.id+'/watch-state',
        payload:{watched:false,expectedRevision:detail.revision,confirmedCount:season.availableCount}});
      await snapshot('season-result',catalog.seasonResultSchema.parse(marked.json()),media);
      const complete = await app.inject({ method: 'POST', url: '/api/movies/3/complete', headers });
      expect(complete.statusCode).toBe(200);
      expect(complete.json().watched).toBe(true);
      await snapshot('completed-episode', movieSchema.parse(complete.json()), media);
      const queued = (await app.inject({ method: 'GET', url: '/api/movies/continue-watching', headers })).json();
      expect(queued).toMatchObject([{ id: 4, nextUp: 'episode', resumePositionMs: 0 }]);
      await snapshot('queued-next', movieListItemSchema.array().parse(queued), media);
      expect((await app.inject({ method: 'GET', url: '/api/movies/4/next', headers })).json()).toBeNull();
    } finally { await app.close(); db.close(); }
  });
  it('describe the playback source, including side-loadable subtitles', async () => {
    const { app, db, media } = fixture();
    try {
      const response = await app.inject({ method: 'GET', url: '/api/movies/1/playback?startProgress=1', headers });
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const source = playbackSourceSchema.parse(response.json());
      expect(source.progressGeneration).toBeDefined();
      expect(source).toMatchObject({ kind: 'direct', streamUrl: '/api/stream/1', mimeType: 'video/x-matroska', durationMs: 6_960_000, resumePositionMs: null, autoSkipCredits: false, framePreviewUrl: '/api/movies/1/frame?' });
      expect(source.subtitles).toHaveLength(1);
      expect(source.subtitles[0]).toMatchObject({ language: 'eng', codec: 'SRT' });
      await snapshot('playback-source', source, media);
      expect(source.credits).toBeNull();
      const refreshed = await app.inject({ method: 'GET', url: '/api/movies/1/playback', headers });
      expect(refreshed.json().progressGeneration).toBeUndefined();
      const order = { generation: source.progressGeneration, sequence: 1 };
      const saved = await app.inject({ method: 'PUT', url: '/api/movies/1/progress', headers,
        payload: { positionMs: 400_000, durationMs: 6_960_000, order } });
      expect(saved.json()).toMatchObject({ applied: true, resumePositionMs: 400_000 });
      const completed = await app.inject({ method: 'POST', url: '/api/movies/1/complete', headers,
        payload: { order: { ...order, sequence: 2 } } });
      expect(completed.json()).toMatchObject({ watched: true, resumePositionMs: null });
      const replay = await app.inject({ method: 'GET', url: '/api/movies/1/playback?startProgress=1', headers });
      expect(replay.json().progressGeneration).not.toBe(source.progressGeneration);
      const staleCompletion = await app.inject({ method: 'POST', url: '/api/movies/1/complete', headers,
        payload: { order: { ...order, sequence: 3 } } });
      expect(staleCompletion.statusCode).toBe(409);
      expect(staleCompletion.json().error).toBe('PLAYBACK_SUPERSEDED');

      const subtitle = await app.inject({ method: 'GET', url: source.subtitles[0].url });
      expect(subtitle.statusCode).toBe(200);
      expect(subtitle.headers['content-type']).toBe('application/x-subrip');
      expect(subtitle.body).toContain('Hello');
      expect((await app.inject({ method: 'GET', url: '/api/movies/1/subtitles/99999' })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/api/movies/999/playback' })).statusCode).toBe(404);
    } finally { await app.close(); db.close(); }
  });

  it('serves browser-ready SRT and VTT sidecars while keeping native SRT bytes', async () => {
    const { app, db, media } = fixture();
    const subrip = '\uFEFF1\r\n00:00:01,000 --> 00:00:35,000\r\nこんにちは नमस्ते 👋\r\n';
    const webvtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:35.000\nBonjour\n';
    writeFileSync(join(media, 'Arrival.2016.eng.srt'), subrip);
    writeFileSync(join(media, 'Arrival.2016.fra.vtt'), webvtt);
    writeFileSync(join(media, 'Arrival.2016.jpn.srt'), 'Invalid subtitle');
    try {
      const source = playbackSourceSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1/playback', headers })).json());
      const english = source.subtitles.find((subtitle) => subtitle.language === 'eng')!;
      const french = source.subtitles.find((subtitle) => subtitle.language === 'fra')!;
      const japanese = source.subtitles.find((subtitle) => subtitle.language === 'jpn')!;
      expect((await app.inject({ method: 'GET', url: english.url })).body).toBe(subrip);
      const converted = await app.inject({ method: 'GET', url: `${english.url}?format=vtt` });
      expect(converted.statusCode).toBe(200);
      expect(converted.headers['content-type']).toMatch(/^text\/vtt/);
      expect(converted.body).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:35.000\nこんにちは नमस्ते 👋\n');
      expect((await app.inject({ method: 'GET', url: french.url })).body).toBe(webvtt);
      expect((await app.inject({ method: 'HEAD', url: `${japanese.url}?format=vtt` })).statusCode).toBe(422);
    } finally { await app.close(); db.close(); }
  });

  it('answers a capability request with an HLS session, and a bare request as before', async () => {
    const open = vi.fn<HlsSessionOpener['open']>().mockResolvedValue({ playlistUrl: '/api/hls/1/session-1/main.m3u8', sessionUrl: '/api/hls/1/session-1' });
    const { app, db, media } = fixture({ sessions: { open }, ffmpegAvailable: async () => true });
    try {
      new MovieRepository(db).applyCreditsChapter(1, 6_780_000);
      // A client that plays only H.264/AAC in MP4: the HDR10 HEVC MKV (no readable Cues) must be transcoded with tone mapping.
      const query = 'containers=mp4,webm&video=h264&audio=aac&hdr=false&audioOrder=1&burnSubtitleOrder=2&startMs=90000';
      const response = await app.inject({ method: 'GET', url: `/api/movies/1/playback?${query}`, headers });
      expect(response.statusCode).toBe(200);
      const source = playbackSourceSchema.parse(response.json());
      expect(source).toMatchObject({ kind: 'hls', streamUrl: '/api/hls/1/session-1/main.m3u8', mimeType: 'application/vnd.apple.mpegurl', mode: 'transcode', sessionUrl: '/api/hls/1/session-1', audioOrder: 1, burnSubtitleOrder: 2 });
      expect(source.reasons).toEqual(['container', 'video-codec', 'audio-codec', 'burn-in', 'hdr']);
      expect(source.credits).toEqual({ startMs: 6_780_000, source: 'chapter' });
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ deviceId: device, startMs: 90_000, keyframesMs: [], decision: expect.objectContaining({ mode: 'transcode', toneMap: true, audioCopy: false }) }));
      await snapshot('playback-source-hls', source, media);

      const bare = playbackSourceSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1/playback', headers })).json());
      expect(bare).toMatchObject({ kind: 'direct', streamUrl: '/api/stream/1' });
      expect(bare).not.toHaveProperty('mode');
      expect(open).toHaveBeenCalledTimes(1);

      expect((await app.inject({ method: 'GET', url: '/api/movies/1/playback?hdr=maybe', headers })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/api/movies/999/playback?video=h264', headers })).statusCode).toBe(404);
    } finally { await app.close(); db.close(); }
  });

  it('reports a busy server and missing conversion support with distinct errors', async () => {
    const busy: HlsSessionOpener = { open: vi.fn().mockRejectedValue(new SessionBusyError()) };
    const { app, db } = fixture({ sessions: busy, ffmpegAvailable: async () => true });
    const { app: bare, db: bareDb } = fixture({ ffmpegAvailable: async () => false });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/movies/1/playback?video=h264', headers });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ error: 'TRANSCODE_BUSY' });
      const noFfmpeg = await bare.inject({ method: 'GET', url: '/api/movies/1/playback?video=h264&maxHeight=1080&forceVideoTranscode=true', headers });
      expect(noFfmpeg.statusCode).toBe(503);
      expect(noFfmpeg.json()).toMatchObject({ error: 'PLAYBACK_UNAVAILABLE', message: expect.stringContaining('ffmpeg') });
    } finally { await app.close(); db.close(); await bare.close(); bareDb.close(); }
  });

  it('reads and sets the profile auto-skip defaults', async () => {
    const { app, db, media } = fixture();
    try {
      const saved = await app.inject({ method: 'PUT', url: '/api/profiles/current/auto-skip', headers, payload: { movie: true, tv: true } });
      expect(saved.statusCode).toBe(200);
      const defaults = autoSkipDefaultsSchema.parse((await app.inject({ method: 'GET', url: '/api/profiles/current/auto-skip', headers })).json());
      expect(defaults).toEqual({ movie: true, tv: true });
      await snapshot('auto-skip-defaults', defaults, media);
      expect(playbackSourceSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1/playback', headers })).json()).autoSkipCredits).toBe(true);
    } finally { await app.close(); db.close(); }
  });

  it('records progress, lists continue watching, and clears it when marked watched', async () => {
    const { app, db, media } = fixture();
    try {
      expect((await app.inject({ method: 'PUT', url: '/api/movies/1/progress', headers: { 'x-device-id': 'not-a-uuid' }, payload: { positionMs: 1_830_000, durationMs: 6_960_000 } })).statusCode).toBe(400);
      // Without x-device-id the single PIN-less profile is used; the progress is the profile's, not the device's.
      expect((await app.inject({ method: 'PUT', url: '/api/movies/1/progress', payload: { positionMs: 600_000, durationMs: 6_960_000 } })).statusCode).toBe(200);
      const saved = await app.inject({ method: 'PUT', url: '/api/movies/1/progress', headers, payload: { positionMs: 1_830_000, durationMs: 6_960_000 } });
      expect(saved.statusCode).toBe(200);
      await snapshot('progress-result', playbackProgressResultSchema.parse(saved.json()), media);

      const detail = movieSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1', headers })).json());
      expect(detail.resumePositionMs).toBe(1_830_000);
      const playback = playbackSourceSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1/playback', headers })).json());
      expect(playback.resumePositionMs).toBe(1_830_000);

      const continueWatching = (await app.inject({ method: 'GET', url: '/api/movies/continue-watching', headers })).json() as unknown[];
      expect(continueWatching.map((item) => movieListItemSchema.parse(item).id)).toEqual([1]);
      await snapshot('continue-watching', continueWatching, media);

      await app.inject({ method: 'PUT', url: '/api/movies/1/watch-state', headers, payload: { watched: true } });
      expect((await app.inject({ method: 'GET', url: '/api/movies/continue-watching', headers })).json()).toEqual([]);

      await app.inject({ method: 'PUT', url: '/api/movies/1/progress', headers, payload: { positionMs: 1_830_000, durationMs: 6_960_000 } });
      expect((await app.inject({ method: 'DELETE', url: '/api/movies/1/progress', headers })).statusCode).toBe(204);
      expect((await app.inject({ method: 'GET', url: '/api/movies/continue-watching', headers })).json()).toEqual([]);
    } finally { await app.close(); db.close(); }
  });

  it('serve titles the library lacks in the shape the native client decodes', async () => {
    const { app, db, media } = fixture();
    vi.spyOn(metadataProviders, 'createMetadataProviders').mockReturnValue([{ name: 'tmdb', searchCandidates: async () => [], getDetails: async () => null, getPersonTitles: async () => [
      { id: '7191', mediaType: 'movie', title: 'Enchanted', releaseDate: '2007-11-20', posterUrl: 'https://image.tmdb.org/t/p/w342/enchanted.jpg', rating: 6.8, role: 'Giselle' },
      { id: '83095', mediaType: 'tv', title: 'Sharp Objects', releaseDate: '2018-07-08', posterUrl: null, rating: null, role: null }
    ] }]);
    vi.spyOn(PosterCacheService.prototype, 'cache').mockImplementation(async (url, _kind, key) => (url ? `${key}.jpg` : null));
    try {
      const response = await app.inject({ method: 'GET', url: '/api/people/suggestions?name=Amy%20Adams', headers });
      expect(response.statusCode).toBe(200);
      const suggestions = titleSuggestionSchema.array().parse(response.json());
      expect(suggestions.map((item) => item.title)).toEqual(['Enchanted', 'Sharp Objects']);
      await snapshot('title-suggestions', suggestions, media);
    } finally { await app.close(); db.close(); }
  });

  it('serve the details of a title the library lacks in the shape the native client decodes', async () => {
    const { app, db, media } = fixture();
    vi.spyOn(metadataProviders, 'createMetadataProviders').mockReturnValue([{ name: 'tmdb', searchCandidates: async () => [], getDetails: async () => ({
      providerId: '7191', title: 'Enchanted', year: 2007, overview: 'A princess is sent to New York.', posterUrl: 'https://image.tmdb.org/t/p/w500/enchanted.jpg', backdropUrl: 'https://image.tmdb.org/t/p/w1280/city.jpg',
      genres: ['Comedy', 'Fantasy'], cast: ['Amy Adams', 'Patrick Dempsey'], rating: 6.8, runtime: 107, imdbId: 'tt0461770', directors: ['Kevin Lima'], trailerKey: 'xyz', logoUrl: 'https://image.tmdb.org/t/p/w500/logo.png',
      castMembers: [{ name: 'Amy Adams', photoUrl: 'https://image.tmdb.org/t/p/w185/adams.jpg' }, { name: 'Patrick Dempsey', photoUrl: null }]
    }) }]);
    vi.spyOn(ratingsProviders, 'createRatingsProviders').mockReturnValue([{ name: 'omdb', getRatings: async () => [{ source: 'imdb', value: 7.1, max: 10 }, { source: 'rottenTomatoes', value: 93, max: 100 }] }]);
    vi.spyOn(PosterCacheService.prototype, 'cache').mockImplementation(async (url, _kind, key) => (url ? `${key}.jpg` : null));
    try {
      const response = await app.inject({ method: 'GET', url: '/api/suggestions/movie/7191', headers });
      expect(response.statusCode).toBe(200);
      const title = unownedTitleSchema.parse(response.json());
      expect(title.cast.map((member) => member.inLibrary)).toEqual([true, false]);
      await snapshot('unowned-title', title, media);
    } finally { await app.close(); db.close(); }
  });

  it('serve recommendations in the shape the native client decodes', async () => {
    const { app, db, media } = fixture();
    try {
      const movies = new MovieRepository(db);
      movies.upsertScanned({ folderId: 1, path: join(media, 'Contact.1997.mkv'), filename: 'Contact.1997.mkv', title: 'Contact', year: 1997, size: 10, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z' });
      movies.applyMetadata(3, { source: 'tmdb', providerId: '686', mediaType: 'movie', title: 'Contact', year: 1997, overview: null, posterFile: null, backdropFile: null, genres: ['Drama', 'Science Fiction'], cast: [], rating: 7.4, runtime: 150, imdbId: 'tt0118884' });
      const response = await app.inject({ method: 'GET', url: '/api/movies/1/recommendations', headers });
      expect(response.statusCode).toBe(200);
      const recommendations = recommendationSchema.array().parse(response.json());
      expect(recommendations.map((item) => item.movie.title)).toEqual(['Contact']);
      await snapshot('recommendations', recommendations, media);
      expect((await app.inject({ method: 'GET', url: '/api/movies/999/recommendations', headers })).statusCode).toBe(404);
    } finally { await app.close(); db.close(); }
  });

  it('serve a title collection in the shape the native client decodes', async () => {
    const { app, db, media } = fixture();
    try {
      new MovieRepository(db).upsertScanned({ folderId: 1, path: join(media, 'Arrival.Sequel.2019.mkv'), filename: 'Arrival.Sequel.2019.mkv', title: 'Arrival Sequel', year: 2019, size: 10, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z' });
      new MovieRepository(db).applyMetadata(3, { source: 'tmdb', providerId: '400', mediaType: 'movie', title: 'Arrival Sequel', year: 2019, overview: null, posterFile: 'sequel.jpg', backdropFile: null, genres: ['Drama'], cast: [], rating: 7.1, runtime: 110, imdbId: 'tt0000400' });
      new MovieExtrasRepository(db).applyExtras(3, { castMembers: [], logoFile: null, collection: { id: 1234, name: 'Arrival Collection' }, trailerKey: null });
      const provider: MetadataProvider = {
        name: 'tmdb', searchCandidates: vi.fn(), getDetails: vi.fn(),
        getCollection: vi.fn().mockResolvedValue({ id: 1234, name: 'Arrival Collection', parts: [
          { id: '329865', title: 'Arrival', year: 2016, posterUrl: null }, { id: '400', title: 'Arrival Sequel', year: 2019, posterUrl: null },
          { id: '401', title: 'Arrival Origins', year: 2022, posterUrl: 'https://image.tmdb.org/t/p/w500/origins.jpg' }] })
      };
      vi.spyOn(metadataProviders, 'createMetadataProviders').mockReturnValue([provider]);
      vi.spyOn(PosterCacheService.prototype, 'cache').mockResolvedValue('tmdb-part-401.jpg');
      const response = await app.inject({ method: 'GET', url: '/api/movies/1/collection', headers });
      expect(response.statusCode).toBe(200);
      const collection = movieCollectionSchema.parse(response.json());
      expect(collection.owned.map((movie) => movie.id)).toEqual([1, 3]);
      expect(collection.missing).toEqual([{ tmdbId: '401', title: 'Arrival Origins', year: 2022, posterUrl: '/media/posters/tmdb-part-401.jpg' }]);
      await snapshot('movie-collection', collection, media);
      expect((await app.inject({ method: 'GET', url: '/api/movies/2/collection', headers })).statusCode).toBe(404);
    } finally { await app.close(); db.close(); }
  });

  it('serve browse responses in the shapes the native client decodes', async () => {
    const { app, db, media } = fixture();
    try {
      const info = serverInfoSchema.parse((await app.inject({ method: 'GET', url: '/api/server-info' })).json());
      expect(info.apiVersion).toBe(1);
      await snapshot('server-info', { ...info, name: 'Ottlib on HOST', version: '0.0.0', addresses: ['192.168.1.10'] }, media);

      await snapshot('movie-list-page', movieListPageSchema.parse((await app.inject({ method: 'GET', url: '/api/movies?limit=1', headers })).json()), media);
      await snapshot('movie', movieSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1', headers })).json()), media);
      await snapshot('movie-unmatched', movieSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/2', headers })).json()), media);
      await snapshot('filter-options', movieFilterOptionsSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/filter-options' })).json()), media);

      const shelf = (await app.inject({ method: 'POST', url: '/api/shelves', payload: { name: 'Sci-Fi', movieIds: [1] } })).json() as { id: number };
      await snapshot('shelf-summaries', shelfSummarySchema.array().parse((await app.inject({ method: 'GET', url: '/api/shelves' })).json()), media);
      await snapshot('shelf-detail', shelfDetailSchema.parse((await app.inject({ method: 'GET', url: `/api/shelves/${shelf.id}`, headers })).json()), media);
    } finally { await app.close(); db.close(); }
  });

  it('hand a Find search to Hashlark when the server is in Hashlark mode', async () => {
    const open = vi.fn();
    const { app, db, media } = fixture({ findHandoff: { name: 'hashlark', available: () => true, open } });
    try {
      new SettingRepository(db).update({ torrentSearchEnabled: true, findProvider: 'hashlark' });
      expect(serverInfoSchema.parse((await app.inject({ method: 'GET', url: '/api/server-info' })).json()).findHandoff).toBe('hashlark');
      const response = await app.inject({ method: 'POST', url: '/api/find/handoff', headers, payload: { title: 'Arrival', year: 2016, imdbId: 'tt2543164' } });
      expect(response.statusCode).toBe(200);
      expect(open).toHaveBeenCalledTimes(1);
      await snapshot('find-handoff', findHandoffResultSchema.parse(response.json()), media);
    } finally { await app.close(); db.close(); }
  });

  it('report the library scan the Sync button starts and follows', async () => {
    const { app, db, media } = fixture();
    try {
      // Nothing has scanned yet: the endpoint answers with a bare status instead of a run.
      const idle = (await app.inject({ method: 'GET', url: '/api/scan/status' })).json();
      expect(idle).toEqual({ status: 'idle' });
      await snapshot('scan-status-idle', idle, media);

      const runs = new ScanRunRepository(db);
      const run = runs.create('scan');
      runs.progress(run.id, 658, 120, 0);
      const running = scanRunSchema.parse((await app.inject({ method: 'GET', url: '/api/scan/status' })).json());
      expect(running).toMatchObject({ status: 'running', filesFound: 658, filesProcessed: 120, finishedAt: null });
      await snapshot('scan-status-running', running, media);

      runs.progress(run.id, 658, 658, 3);
      runs.finish(run.id, 'completed');
      const completed = scanRunSchema.parse((await app.inject({ method: 'GET', url: '/api/scan/status' })).json());
      expect(completed).toMatchObject({ status: 'completed', titlesAdded: 3, errorSummary: null });
      await snapshot('scan-status-completed', completed, media);
    } finally { await app.close(); db.close(); }
  });

  it('sign in with the access PIN and hand keyed stream links to players', async () => {
    const { app, db, media } = fixture();
    try {
      await app.inject({ method: 'PUT', url: '/api/auth/pin', payload: { newPin: '2468' } });
      expect(serverInfoSchema.parse((await app.inject({ method: 'GET', url: '/api/server-info' })).json()).authRequired).toBe(true);
      expect((await app.inject({ method: 'GET', url: '/api/movies/1', headers })).statusCode).toBe(401);
      const status = authStatusSchema.parse((await app.inject({ method: 'GET', url: '/api/auth/status' })).json());
      expect(status).toEqual({ pinEnabled: true, authenticated: false });
      await snapshot('auth-status', status, media);

      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { pin: '1111' } })).statusCode).toBe(401);
      const login = pinLoginResultSchema.parse((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { pin: '2468' } })).json());
      await snapshot('pin-login-result', login, media);
      const authorized = { ...headers, authorization: `Bearer ${login.token}` };
      expect((await app.inject({ method: 'GET', url: '/api/movies/1', headers: authorized })).statusCode).toBe(200);

      const source = playbackSourceSchema.parse((await app.inject({ method: 'GET', url: '/api/movies/1/playback', headers: authorized })).json());
      expect(source.streamUrl).toMatch(/^\/api\/stream\/1\?key=v1\.\d+\.[\w-]{43}$/);
      expect(source.framePreviewUrl).toBe(source.streamUrl.replace('/api/stream/1', '/api/movies/1/frame'));
      expect((await app.inject({ method: 'HEAD', url: source.streamUrl })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: source.subtitles[0].url })).statusCode).toBe(200);
      expect((await app.inject({ method: 'HEAD', url: '/api/stream/1' })).statusCode).toBe(401);
      expect((await app.inject({ method: 'HEAD', url: source.streamUrl.replace('/stream/1', '/stream/2') })).statusCode).toBe(401);
    } finally { await app.close(); db.close(); }
  });
});

// A second fixture DB with two profiles — the owner "Home" (no PIN) and "Kids" (PIN 1234) — for the profile endpoints.
describe('native client profile endpoints', () => {
  it('lists, selects, reads and edits profiles, and refuses requests without a session', async () => {
    const { app, db, media } = fixture();
    try {
      const kids = profileSummarySchema.parse((await app.inject({ method: 'POST', url: '/api/profiles', payload: { name: 'Kids', color: '#17c964', pin: '1234' } })).json());
      const profiles = profileSummarySchema.array().parse((await app.inject({ method: 'GET', url: '/api/profiles' })).json());
      expect(profiles.map((profile) => [profile.name, profile.hasPin, profile.isOwner])).toEqual([['Home', false, true], ['Kids', true, false]]);
      await snapshot('profiles', profiles, media);

      const required = await app.inject({ method: 'GET', url: '/api/movies', headers });
      expect(required.statusCode).toBe(409);
      await snapshot('profile-required', required.json(), media);

      const wrongPin = await app.inject({ method: 'POST', url: `/api/profiles/${kids.id}/select`, headers, payload: { pin: '0000' } });
      expect(wrongPin.statusCode).toBe(403);
      await snapshot('profile-pin-invalid', wrongPin.json(), media);

      const home = profiles.find((profile) => profile.isOwner)!;
      const selected = profileSelectResultSchema.parse((await app.inject({ method: 'POST', url: `/api/profiles/${home.id}/select`, headers, payload: {} })).json());
      await snapshot('profile-select-result', selected, media);
      const authorized = { ...headers, [PROFILE_SESSION_HEADER]: selected.token };

      const me = profileMeSchema.parse((await app.inject({ method: 'GET', url: '/api/profiles/me', headers: authorized })).json());
      expect(me.profile).toEqual(home);
      await snapshot('profile-me', me, media);

      const patched = await app.inject({ method: 'PATCH', url: `/api/profiles/${kids.id}`, headers: authorized, payload: { color: '#006fee' } });
      expect(patched.statusCode).toBe(200);
      await snapshot('profile-summary', profileSummarySchema.parse(patched.json()), media);
    } finally { await app.close(); db.close(); }
  });
});
