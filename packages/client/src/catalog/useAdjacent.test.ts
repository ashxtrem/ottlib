import { expect,it } from 'vitest';
import type { BrowseItem,Season } from '@ottlib/shared/catalog';
import { neighbors } from './useAdjacent';

it('finds episodes on either side of a page boundary without jumping gaps',async()=>{
  const season={season:2,count:5,gaps:[5]} as Season;
  const page=async(cursor:string)=>({
    items:(cursor?[4,6]:[1,2,3]).map(episode=>({episode,season:2,available:true,canPlay:true} as BrowseItem)),
    nextCursor:cursor?null:'next',revision:'same',total:5
  });
  expect((await neighbors(3,season,page)).map(i=>i.episode)).toEqual([2,4]);
  expect((await neighbors(4,season,page)).map(i=>i.episode)).toEqual([3]);
});
