import { useQuery } from '@tanstack/react-query';
import type { PlaybackSource } from '@ottlib/shared';
import { mediaGrantSchema } from '@ottlib/shared/household';
import { api } from '../hooks/apiClient';
import { useCurrentProfile } from '../hooks/useProfile';
import { useCapabilities } from '../catalog/useCatalog';

export function granted(path:string,grant:string) {
  const url=new URL(path,location.origin);
  if(url.origin!==location.origin || !url.pathname.startsWith('/api/'))throw Error('Unexpected media address');
  url.searchParams.delete('key');
  url.searchParams.set('grant',grant);
  return url.pathname+url.search;
}

export function grantSource(source:PlaybackSource,grant:string):PlaybackSource {
  return {...source,streamUrl:granted(source.streamUrl,grant),framePreviewUrl:granted(source.framePreviewUrl,grant),
    subtitles:source.subtitles.map(s=>({...s,url:granted(s.url,grant)}))};
}

export async function mediaGrant(id:number,token:string|null,signal?:AbortSignal) {
  return mediaGrantSchema.parse(await api('/api/movies/'+id+'/media-grant',{method:'POST',cache:'no-store',signal},token));
}

export function useArt(path?:string) {
  const {caps,scope}=useCapabilities();
  const protectedMedia=!!caps?.features.protectedMedia;
  const id=Number(path?.match(/^\/api\/artwork\/(\d+)\//)?.[1]);
  const token=useCurrentProfile().data?.token ?? null;
  const grant=useQuery<Awaited<ReturnType<typeof mediaGrant>>>({
    queryKey:['art-grant',scope,id],enabled:protectedMedia && !!id,
    queryFn:({signal})=>mediaGrant(id,token,signal),retry:false,gcTime:0,staleTime:60000,
    refetchInterval:q=>q.state.data?Math.max(10000,q.state.data.expiresAtMs-Date.now()-60000):false
  });
  if(!protectedMedia)return path;
  return path && id && grant.data && grant.data.expiresAtMs>Date.now()?granted(path,grant.data.grant):undefined;
}
