import { browsePageSchema, browseQuerySchema, homeSchema, titleDetailSchema } from '@ottlib/shared/catalog';
import { safeStorage } from '../utils/pageStorage';

const cacheKey='ottlib-summaries-v1';
const maxLength=700_000;
const maxPages=12;
export const maxAge=24*60*60*1000;
type Snapshot={path:string;time:number;data:unknown};

function summary(path:string,data:unknown) {
  const [route,query]=path.split('?');
  const params=new URLSearchParams(query);
  if(params.has('q') || path.includes('#') || path.indexOf('?')!==path.lastIndexOf('?'))return;
  if(!browseQuerySchema.strict().safeParse(Object.fromEntries(params)).success)return;
  const schema=route==='/api/home'?homeSchema:
    /^\/api\/(titles|series)\/[^/]+$/.test(route)?titleDetailSchema:
    /^\/api\/(catalog|profiles\/current\/list|series\/[^/]+\/seasons\/[^/]+|home\/rows\/[^/]+)$/.test(route)?browsePageSchema:null;
  const parsed=schema?.safeParse(data);
  if(!parsed?.success)return;
  // Strip unknown fields with shared schemas, then remove all media references.
  return JSON.parse(JSON.stringify(parsed.data,(k,v)=>k.endsWith('Url')?null:k==='artwork'?{}:v));
}

export function summaries(raw:string|null,scope:string,now=Date.now()):Snapshot[] {
  if(!raw || raw.length>maxLength)return [];
  try {
    const parsed=JSON.parse(raw);
    if(parsed?.scope!==scope || !Array.isArray(parsed.items))return [];
    const result:Snapshot[]=[];
    for(const item of parsed.items.slice(0,maxPages)){
      if(typeof item?.path!=='string' || !Number.isSafeInteger(item.time) || item.time>now || now-item.time>=maxAge)continue;
      const data=summary(item.path,item.data);
      if(data && (item.path!=='/api/home' || data.expiresAtMs>now))result.push({time:item.time,path:item.path,data});
    }
    return result;
  } catch { return []; }
}

export function clearSummaries(){
  try { safeStorage()?.removeItem(cacheKey); } catch { /* Optional storage. */ }
}

export function readSummaries(scope:string){
  try { return summaries(safeStorage()?.getItem(cacheKey) ?? null,scope); } catch { return []; }
}

export function saveSummary(scope:string,path:string,value:unknown){
  try {
    const data=summary(path,value);
    if(!data)return;
    const items=[{path,time:Date.now(),data},...readSummaries(scope).filter(item=>item.path!==path)].slice(0,maxPages);
    while(items.length){
      const json=JSON.stringify({scope,items});
      if(json.length<=maxLength){
        safeStorage()?.setItem(cacheKey,json);
        return;
      }
      items.pop();
    }
  } catch { /* Optional storage. */ }
}
