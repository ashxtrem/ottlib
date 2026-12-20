import { expect,it } from 'vitest';
import type { BrowseItem,Version } from '@ottlib/shared/catalog';
import { editionKey, needsEditionCheck, selectedFile } from './edition';

const missing={kind:'series',key:'show',seriesId:'show',selectedSeason:0,selectedEpisode:2,
  movieId:null,resumePositionMs:50000} as BrowseItem;
const restored={...missing,movieId:7};
const episode={...restored,kind:'episode' as const,key:'opaque',season:0,episode:2};
const alternate={movieId:9,available:true} as Version;

it('shares one choice across series, unavailable resume, restored file and episode routes',()=>{
  const key=editionKey('profile',missing);
  expect(key).toBeTruthy();
  expect(editionKey('profile',restored)).toBe(key);
  expect(editionKey('profile',episode)).toBe(key);
  expect(editionKey('profile',{...missing,selectedEpisode:3})).not.toBe(key);
  expect(editionKey('profile',{...missing,selectedSeason:1})).not.toBe(key);
  expect(editionKey('other',episode)).not.toBe(key);
  expect(editionKey('profile',{...missing,selectedEpisode:null})).toBeNull();
});

it('requires review instead of silently changing a remembered file',()=>{
  const fresh={...episode,resumePositionMs:null};
  expect(selectedFile(missing,[alternate],'9')).toBeNull();
  expect(selectedFile(restored,[alternate],'9')).toBe(7);
  expect(selectedFile(fresh,[alternate],'9')).toBe(9);
  expect(selectedFile(fresh,[{...alternate,available:false}],'9')).toBe(7);
  expect(needsEditionCheck(episode,'9')).toBe(true);
  expect(needsEditionCheck(episode,'7')).toBe(false);
});
