import { onlineManager } from '@tanstack/react-query';

// Increment on disconnect, before the next automatic capability request can begin.
// Even pages that unmounted while offline cannot reuse an earlier live response.
let generation=0;
onlineManager.subscribe(online=>{if(!online)generation++;});
export const connectionGeneration=()=>generation;
export const subscribeConnection=(notify:()=>void)=>onlineManager.subscribe(notify);

export const catalogPageKey=(scope:string|null|undefined,path:string,cacheable:boolean,connection:number,errorUpdatedAt:number)=>
  ['catalog',scope,path,cacheable,connection,errorUpdatedAt] as const;

export function connectionReady(verified:number|undefined,failed:boolean){
  return onlineManager.isOnline() && !failed && verified===generation;
}
