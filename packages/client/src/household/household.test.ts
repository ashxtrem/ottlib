import { afterEach,describe,expect,it,vi } from 'vitest';
import type { PlaybackSource } from '@ottlib/shared';
import type { Marker,Policy } from '@ottlib/shared/household';
import { playedInterval } from './useActivity';
import { historyRange } from './History';
import { currentMarker } from './Markers';
import { preview } from './Policies';
import { readInvitation } from './Remote';
import { granted,grantSource } from './media';

afterEach(()=>vi.unstubAllGlobals());

describe('household web controls',()=>{
  it('uses real playing time with a media movement cap',()=>{
    expect(playedInterval(1000,2000,2)).toBe(1000);
    expect(playedInterval(5000,1000,1)).toBe(1000);
    expect(playedInterval(0,150000,1)).toBe(0);
    expect(playedInterval(200,-100,1)).toBe(0);
  });
  it('ends the date filter at the next local midnight',()=>{
    const query=historyRange('2026-03-08','2026-03-08',30);
    expect(Number(query.get('fromMs'))).toBe(+new Date(2026,2,8));
    expect(Number(query.get('toMs'))).toBe(+new Date(2026,2,9));
    expect(query.get('offset')).toBe('30');
  });
  it('applies file blocks first and handles missing ratings explicitly',()=>{
    const policy:Policy={allow:[1,2],deny:[1],ceiling:10,allowUnrated:false};
    expect(preview(policy,1,4)).toBe(false);
    expect(preview(policy,2,null)).toBe(true);
    expect(preview(policy,3,null)).toBe(false);
    expect(preview(policy,3,10)).toBe(true);
    expect(preview(policy,3,11)).toBe(false);
  });
  it('skips only unambiguous confirmed ranges inside the file',()=>{
    const m:Marker={kind:'intro',startMs:100,endMs:200,source:'chapter',confidence:1};
    expect(currentMarker([m],100,300)).toEqual(m);
    expect(currentMarker([m,m],100,300)).toBeUndefined();
    expect(currentMarker([m],100,200)).toBeUndefined();
    expect(currentMarker([m],200,300)).toBeUndefined();
    expect(currentMarker([{...m,confidence:0.8}],110,300)).toBeUndefined();
    expect(currentMarker([{...m,source:'owner',kind:'credits'}],110,200)).toBeDefined();
  });
  it('rejects expired QR invitations and never follows supplied addresses',()=>{
    const data={tvName:'Den',code:'a'.repeat(32),expiresAtMs:Date.now()+30000};
    expect(readInvitation(JSON.stringify({...data,url:'https://other'}))).toEqual(data);
    expect(()=>readInvitation(JSON.stringify({...data,expiresAtMs:1}))).toThrow();
  });
  it('scopes browser URLs while retaining the authenticated HLS session endpoint',()=>{
    vi.stubGlobal('location',{origin:'https://home'});
    const source={streamUrl:'/api/hls/5/a/main.m3u8?key=old',sessionUrl:'/api/hls/5/a',
      framePreviewUrl:'/api/movies/5/frame?',subtitles:[{url:'/api/movies/5/subtitles/1?format=vtt'}]} as unknown as PlaybackSource;
    const next=grantSource(source,'ticket');
    expect(next.streamUrl).toBe('/api/hls/5/a/main.m3u8?grant=ticket');
    expect(next.framePreviewUrl).toBe('/api/movies/5/frame?grant=ticket');
    expect(next.subtitles[0].url).toContain('format=vtt&grant=ticket');
    expect(next.sessionUrl).toBe(source.sessionUrl);
    expect(()=>granted('//elsewhere/api/stream/5','ticket')).toThrow();
  });
});
