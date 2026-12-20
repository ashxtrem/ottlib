import { describe, expect, it } from 'vitest';
import { maxAge, summaries } from './summaries';

describe('offline summary eligibility',()=>{
  const time=1000;
  const data={revision:'r',total:0,items:[],nextCursor:null,streamUrl:'secret',grant:'private'};
  const page={path:'/api/catalog',time,data};
  const read=(items:unknown[],now=time)=>summaries(JSON.stringify({scope:'server',items}),'server',now);

  it('rejects expired, malformed, future and unsupported pages',()=>{
    expect(read([page],time+maxAge)).toEqual([]);
    expect(read([page],time-1)).toEqual([]);
    expect(read([{...page,data:{}},{...page,path:'/api/catalog?q=secret'},
      {...page,path:'/api/catalog?grant=secret'},{...page,path:'/api/movies/1/playback'}])).toEqual([]);
    const home={path:'/api/home',time,data:{revision:'r',rows:[],expiresAtMs:time+10}};
    expect(read([home],time+9)).toHaveLength(1);
    expect(read([home],time+10)).toEqual([]);
  });

  it('bounds retained pages and discards fields outside the shared summary schema',()=>{
    const result=read(Array.from({length:15},(_,i)=>({...page,path:'/api/catalog?year='+(2000+i)})));
    expect(result).toHaveLength(12);
    expect(result[0].data).toEqual({revision:'r',total:0,items:[],nextCursor:null});
  });
});
