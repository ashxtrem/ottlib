import { expect,it } from 'vitest';
import { chapterRanges } from './chapterRanges.js';

it('accepts named chapters without extending credits or guessing ambiguous intros',()=>{
  const chapters=[
    {title:'Recap',startMs:0,endMs:5000},
    {title:'Opening Titles',startMs:5000,endMs:12000},
    {title:'End credits',startMs:80000,endMs:95000},
    {title:'Post-credits scene',startMs:95000,endMs:100000}
  ];
  expect(chapterRanges(chapters,100000).markers).toEqual([
    {kind:'recap',startMs:0,endMs:5000},{kind:'intro',startMs:5000,endMs:12000},
    {kind:'credits',startMs:80000,endMs:95000}
  ]);
  expect(chapterRanges([...chapters,{title:'Intro',startMs:9000,endMs:10000}],100000).markers)
    .toHaveLength(2);
});
