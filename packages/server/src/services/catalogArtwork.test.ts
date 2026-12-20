import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { expect,it,vi } from 'vitest';
import { CatalogArtwork, variants } from './catalogArtwork.js';
import { fakeJpeg } from './frames/frameFixture.js';

const access = { bind: (_id: number, profile: number) => ({
  namespace: String(profile), live: () => true, media: async () => true as const
}) };
const fixtureImage = (text: string) => Buffer.concat([fakeJpeg.subarray(0,4), Buffer.from(text), fakeJpeg.subarray(-2)]);

it('pauses optional artwork during playback and reuses cached variants while busy',async()=>{
  const file={id:1,poster:null,backdrop:null,episode:1,watched:1,missing:0,size:1,mtime:1,physicalEdition:'first'};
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
  }),()=>busy,{movieFile},access);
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

it('rejects a cached still after only the physical edition changes',async()=>{
  const file={id:1,poster:null,backdrop:null,episode:1,watched:1,missing:0,size:1,mtime:1,physicalEdition:'first'};
  const run=vi.fn(async(args:string[])=>{
    await writeFile(args.at(-1)!,fixtureImage(file.physicalEdition));
    return {code:0,stdout:'',stderr:''};
  });
  const art=new CatalogArtwork({artwork:()=>file},'',async()=>({
    path:'fixture',version:'test',encoders:new Set<string>(),filters:new Set<string>(),run
  }),()=>false,{movieFile:async()=>({id:1,path:'fixture/a.mkv',folderPath:'fixture',filename:'a.mkv',missing:false})},access);
  const request=(url:string)=>art.render(1,'still',480,url.split('/').at(-1)!,1);
  const old=variants(file,true).still480;
  expect(await request(old)).toEqual(fixtureImage('first'));
  expect(await request(old)).toEqual(fixtureImage('first'));
  expect(run).toHaveBeenCalledTimes(1);
  file.physicalEdition='replacement';
  const current=variants(file,true).still480;
  expect(current).not.toBe(old);
  expect(await request(old)).toBeUndefined();
  expect(await request(current)).toEqual(fixtureImage('replacement'));
  expect(run).toHaveBeenCalledTimes(2);
});

const fixture = (id:number) => ({id,poster:'x.jpg',backdrop:null,episode:1,watched:1,missing:0,size:1,mtime:1,physicalEdition:'first'});
const playback = { movieFile: async () => { throw new Error('unexpected movie read'); } };
const binary = (run: (args:string[]) => Promise<{code:number;stdout:string;stderr:string}>) =>
  async () => ({path:'fixture',version:'test',encoders:new Set<string>(),filters:new Set<string>(),run});
const success = {code:0,stdout:'',stderr:''};

it('serializes a cold Home burst and combines concurrent duplicate requests', async () => {
  let active = 0;
  let peak = 0;
  const run = vi.fn(async (args:string[]) => {
    peak = Math.max(peak, ++active);
    await writeFile(args.at(-1)!, fakeJpeg);
    active--;
    return success;
  });
  const art = new CatalogArtwork({artwork:fixture}, '', binary(run), () => false, playback, access);
  const requests = Array.from({length:24}, (_,i) => {
    const id = i%12+1;
    return art.render(id, 'fallback', 480, variants(fixture(id)).fallback480.split('/').at(-1)!, 1);
  });
  expect(await Promise.all(requests)).toEqual(Array(24).fill(fakeJpeg));
  expect(peak).toBe(1);
  expect(run).toHaveBeenCalledTimes(12);
});

it('discards a render after a revision change and skips a queued obsolete source', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  const files = [fixture(1),fixture(2)];
  const run = vi.fn(async (args:string[]) => {
    await gate;
    await writeFile(args.at(-1)!,fakeJpeg);
    return success;
  });
  const art = new CatalogArtwork({artwork:id=>files[id-1]}, '', binary(run), () => false, playback, access);
  const pending = files.map(file => art.render(file.id,'fallback',480,variants(file).fallback480.split('/').at(-1)!,1));
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
  files[0].mtime++;
  files[1].missing=1;
  release();
  expect(await Promise.all(pending)).toEqual([undefined,undefined]);
  expect(run).toHaveBeenCalledOnce();
});

it('reuses disk entries only for the same viewer and unchanged local source', async () => {
  const root = await mkdtemp(join(tmpdir(),'ott-art-test-'));
  try {
    const path = join(root,'posters','x.jpg');
    await mkdir(join(root,'posters'));
    await writeFile(path,fakeJpeg);
    const run = vi.fn(async (args:string[]) => {
      await writeFile(args.at(-1)!,fakeJpeg);
      return success;
    });
    const rev = variants(fixture(1)).poster240.split('/').at(-1)!;
    const request = (profile:number, width=240, busy=false) =>
      new CatalogArtwork({artwork:fixture},root,binary(run),()=>busy,playback,access).render(1,'poster',width,rev,profile);
    expect(await request(1)).toEqual(fakeJpeg);
    expect(await request(1,240,true)).toEqual(fakeJpeg);
    expect(await request(1,480,true)).toEqual(fakeJpeg);
    expect(await request(2,240,true)).toBeNull();
    expect(run).toHaveBeenCalledOnce();
    await writeFile(path,fixtureImage('changed'));
    expect(await request(1,240,true)).toBeNull();
    await rm(path);
    expect(await request(1)).toBeUndefined();
  } finally { await rm(root,{recursive:true,force:true}); }
});

it('releases disconnected duplicates without waiting for a shared still or rechecking their media', async () => {
  const file = fixture(1);
  const urls = variants(file,true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  const run = vi.fn(async (args:string[]) => {
    if (args.includes('-skip_frame')) await gate;
    await writeFile(args.at(-1)!,fakeJpeg);
    return success;
  });
  const media = vi.fn(async () => true as const);
  const art = new CatalogArtwork({artwork:()=>file},'',binary(run),()=>false,
    {movieFile:async()=>({id:1,path:'fixture/a.mkv',folderPath:'fixture',filename:'a.mkv',missing:false})},
    {bind:()=>({...access.bind(1,1),media})});
  const card = () => art.render(1,'fallback',480,urls.fallback480.split('/').at(-1)!,1);
  expect(await card()).toEqual(fakeJpeg);
  const controllers = Array.from({length:64},()=>new AbortController());
  const pending = controllers.map(({signal}) => art.render(1,'still',480,urls.still480.split('/').at(-1)!,1,{signal}));
  await vi.waitFor(()=>expect(run).toHaveBeenCalledTimes(2));
  try {
    expect(await card()).toBeNull();
    media.mockClear();
    for (const controller of controllers.slice(0,-1)) controller.abort();
    await new Promise<void>(resolve=>setImmediate(resolve));
    expect(media).not.toHaveBeenCalled();
    expect(await card()).toEqual(fakeJpeg);
  } finally { release(); }
  expect(await Promise.all(pending)).toEqual([...Array(63).fill(undefined),fakeJpeg]);
  expect(run).toHaveBeenCalledTimes(2);
});
