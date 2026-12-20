import { writeFile } from 'node:fs/promises';
import { expect,it,vi } from 'vitest';
import { CatalogArtwork, variants } from './catalogArtwork.js';
import { fakeJpeg } from './frames/frameFixture.js';

it('pauses optional artwork during playback and reuses cached variants while busy',async()=>{
  const file={id:1,poster:null,backdrop:null,episode:1,watched:1,missing:0,size:1,mtime:1};
  const urls=variants(file,true);
  const rev=urls.fallback480.split('/').at(-1)!;
  let busy=true;
  const run=vi.fn(async(args:string[])=>{
    await writeFile(args.at(-1)!,fakeJpeg);
    return {code:0,stdout:'',stderr:''};
  });
  const movieFile=vi.fn(async()=>{throw new Error('unexpected media read');});
  const art=new CatalogArtwork({artwork:()=>file},'',async()=>({
    path:'fixture',version:'test',encoders:new Set<string>(),filters:new Set<string>(),run
  }),()=>busy,{movieFile});
  const request=()=>art.render(1,'fallback',480,rev,1);
  expect(await request()).toBeNull();
  expect(await art.render(1,'still',480,urls.still480.split('/').at(-1)!,1)).toBeNull();
  expect(movieFile).not.toHaveBeenCalled();
  busy=false;
  expect(await request()).toEqual(fakeJpeg);
  busy=true;
  expect(await request()).toEqual(fakeJpeg);
  expect(run).toHaveBeenCalledTimes(1);
  expect(variants({...file,mtime:2},true).still480).not.toBe(urls.still480);
});
