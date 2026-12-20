import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../hooks/apiClient';
import { getProfileToken } from '../hooks/profileSession';
import { useCurrentProfile } from '../hooks/useProfile';
import { useCapabilities } from '../catalog/useCatalog';

export function usePrivate<T>(path:string,enabled=true,refresh?:number) {
  const {scope,isError}=useCapabilities();
  const token=useCurrentProfile().data?.token;
  const active=enabled && !!scope && !isError;
  const query=useQuery({
    queryKey:['household',scope,path],enabled:active,gcTime:0,retry:false,refetchInterval:refresh,
    queryFn:({signal})=>api<T>(path,{signal,cache:'no-store'},token)
  });
  return {...query,data:active && !query.isError && !query.isPaused?query.data:undefined};
}

export function useChange<T=unknown>() {
  const client=useQueryClient();
  const token=useCurrentProfile().data?.token;
  const {scope,isError}=useCapabilities();
  return useMutation({
    networkMode:'always',retry:false,gcTime:0,
    mutationFn:async ({path,method,body}:{path:string;method:string;body?:unknown})=>{
      if(!scope || isError || token!==getProfileToken())throw Error('Check your profile and reconnect.');
      return api<T>(path,{method,body:JSON.stringify(body),cache:'no-store'},token);
    },
    onSuccess:async (_,change)=>{
      if(token!==getProfileToken() || change.path.endsWith('/commands') || change.path.endsWith('/analyze'))return;
      if(change.path.endsWith('/policy') || change.path.endsWith('/classification'))
        await client.invalidateQueries({queryKey:['capabilities']});
      await client.invalidateQueries({queryKey:['household',scope]});
    }
  });
}
