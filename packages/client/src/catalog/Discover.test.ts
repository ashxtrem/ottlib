import { describe,expect,it } from 'vitest';
import type { Capabilities, BrowseItem } from '@ottlib/shared/catalog';
import { scopeOf,summaries } from './useCatalog';
import { rulesOf } from './Discover';
import { playerPath,seriesPath } from './Title';

describe('grouped browsing',()=>{
  it('never mixes last-good pages across servers, restores, profiles or policies',()=>{
    const caps={installationId:'server',dataEpoch:'epoch',profileId:4,policyRevision:'policy'} as Capabilities;
    const raw=JSON.stringify({scope:scopeOf(caps),items:[{path:'/api/home',data:{rows:[]},time:1}]});
    expect(summaries(raw,scopeOf(caps))).toHaveLength(1);
    for(const change of [{installationId:'new'},{dataEpoch:'next'},{profileId:5},{policyRevision:'other'}])
      expect(summaries(raw,scopeOf({...caps,...change}))).toEqual([]);
    expect(summaries('{',scopeOf(caps))).toEqual([]);
  });

  it('saves only validated rules, excluding temporary paging and sorting',()=>{
    const parsed=rulesOf(new URLSearchParams('audioLanguage=hin&genre=Action&quality=4K&maxRuntime=90&watched=false&sort=year&cursor=bad'));
    expect(parsed.data).toEqual({audioLanguage:'hin',genre:'Action',quality:'4K',maxRuntime:90,watched:false});
    expect(rulesOf(new URLSearchParams('minRating=100')).success).toBe(false);
  });

  it('keeps opaque title keys and the selected file intact',()=>{
    expect(seriesPath('A / B','S/1')).toBe('/series/A%20%2F%20B/seasons/S%2F1');
    expect(playerPath({seriesId:'a&b'} as BrowseItem,21,'series')).toBe('/watch/21?intent=series&series=a%26b');
  });
});
