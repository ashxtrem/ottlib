import { useQuery } from '@tanstack/react-query';
import type { BrowsePage,Season } from '@ottlib/shared/catalog';
import { api } from '../hooks/apiClient';
import { useCurrentProfile } from '../hooks/useProfile';
import { useCapabilities } from './useCatalog';

export async function neighbors(current:number,season:Season,load:(cursor:string)=>Promise<BrowsePage>) {
  const results:BrowsePage['items']=[];
  let cursor='',seen=0;
  do {
    const page=await load(cursor);
    for(const item of page.items) {
      if(item.season!==season.season || item.episode==null)continue;
      if(item.episode>current+1)return results;
      if(Math.abs(item.episode-current)===1 && !season.gaps.includes(item.episode) &&
        item.available && item.canPlay && !item.requiresConfirmation)results.push(item);
    }
    if(!page.items.length)break;
    seen+=page.items.length;
    cursor=page.nextCursor ?? '';
  } while(cursor && seen<season.count);
  return results;
}

export function useAdjacent(path:string,season:Season,current?:number|null,revision?:string) {
  const {scope}=useCapabilities();
  const token=useCurrentProfile().data?.token;
  const query=useQuery({
    queryKey:['catalog',scope,path,'neighbors',current,revision],
    enabled:current!=null && !!revision && !!scope,retry:false,gcTime:0,
    queryFn:({signal})=>neighbors(current!,season,async cursor=>{
      const page=await api<BrowsePage>(path+'?limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''),{signal},token);
      if(page.revision!==revision)throw Error('Season changed');
      return page;
    })
  });
  return query.isError?undefined:query.data;
}
