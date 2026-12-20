import { it,expect } from 'vitest';
import { repeatedIntro } from './markerTrial.js';

it('requires three distinct episodes with a single bounded repeated segment',()=>{
  const tracks=[0,1,2].map(n=>Array.from({length:180},(_,i)=>i>=20 && i<50 ? String(i) : n+'-'+i));
  expect(repeatedIntro(tracks)).toMatchObject({startMs:20000,endMs:50000,source:'repeated'});
  expect(repeatedIntro(tracks.slice(1))).toBeNull();
  for (const t of tracks) t.fill('silence',20,50);
  expect(repeatedIntro(tracks)).toBeNull();
  for (const t of tracks) for (let i=0;i<25;i++) t[i+10]=t[i+70]=String(i);
  expect(repeatedIntro(tracks)).toBeNull();
});
