import { useQuery } from '@tanstack/react-query';
import type { CatalogFile } from '@ottlib/shared/catalog';
import { api } from './apiClient';

/** Resolve peers once before starting a generation. WatchPage independently revalidates access. */
export function usePlaybackFile(id:number,scope:string|null|undefined,enabled:boolean,token:string|null) {
  return useQuery<CatalogFile>({
    queryKey:['playback-file',scope,id],
    enabled:query=>enabled && !!scope && !query.state.data,
    gcTime:0,retry:false,
    queryFn:({signal})=>api<CatalogFile>('/api/catalog/file/'+id,{signal,cache:'no-store'},token)
  });
}
