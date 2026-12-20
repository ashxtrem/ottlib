import { describe, expect, it } from 'vitest';
import type { Movie } from '@ottlib/shared';
import type { NextDecision } from '@ottlib/shared/catalog';
import { continuation, entry, canAdvance, sameDecision, startQuery } from './queue';
import { playbackQuery } from './browserCaps';

describe('intentional starts',()=>{
  it('requires Play all to follow shelf order and rejects malformed shelf references',()=>{
    for(const search of ['shelf=9','intent=orderedShelf','intent=orderedShelf&shelf=-1','intent=oops'])
      expect(entry(new URLSearchParams(search))).toEqual({intent:'single',shelfId:undefined});
    const ordered=entry(new URLSearchParams('shelf=9&intent=orderedShelf'));
    expect(startQuery(ordered.intent,ordered.shelfId)).toBe('&intent=orderedShelf&shelfId=9');
  });

  it('keeps an explicit single separate from a resumed queue',()=>{
    expect(entry(new URLSearchParams(),{intent:'resume'}).intent).toBe('resume');
    expect(entry(new URLSearchParams('intent=single'),{intent:'resume'}).intent).toBe('single');
    expect(startQuery('resume',5)).toBe('&intent=resume');
    expect(startQuery(undefined,5)).toBe('');
  });

  it('stops on a different successor, gaps, changed eligibility or unavailable media',()=>{
    const a:NextDecision={intent:"series",shelfId:null,target:{id:3} as Movie,autoplay:true,reason:'series',requiresConfirmation:false,gap:false};
    expect(canAdvance(a)).toBe(true);
    expect(sameDecision(a,{...a,target:{id:4} as Movie})).toBe(false);
    for(const patch of [{autoplay:false},{target:null},{requiresConfirmation:true},{gap:true},{target:{id:3,missing:true} as Movie}]) {
      const b={...a,...patch};
      expect(sameDecision(a,b)).toBe(false);
      expect(canAdvance(b)).toBe(false);
    }
  });

  it('preserves the resolved shelf across resume and rejects a changed context',()=>{
    const resumed={target:{id:7} as Movie,reason:'orderedShelf',intent:'orderedShelf' as const,shelfId:6,
      requiresConfirmation:false,gap:false,autoplay:true};
    expect(continuation(resumed,'resume')).toEqual({intent:'orderedShelf',shelfId:6});
    const changed={...resumed,shelfId:8};
    expect(sameDecision(resumed,changed)).toBe(false);
  });

  it('forces a different source without initiating another generation',()=>{
    const query=playbackQuery({containers:['mp4'],video:['h264'],audio:['aac'],hdr:false},
      {forceVideoTranscode:true,startMs:4500,audioOrder:2,burnSubtitleOrder:5});
    expect(Object.fromEntries(new URLSearchParams(query))).toMatchObject({forceVideoTranscode:'true',startMs:'4500',audioOrder:'2',burnSubtitleOrder:'5'});
    expect(query).not.toContain('startProgress');
  });
});
