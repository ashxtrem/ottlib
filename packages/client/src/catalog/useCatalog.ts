import { catalogPageKey, connectionGeneration, connectionReady, subscribeConnection } from './connection';
import { clearSummaries, maxAge, readSummaries, saveSummary } from './summaries';
import { useEffect,useMemo,useReducer,useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient, onlineManager } from '@tanstack/react-query';
import { capabilitiesSchema, type Capabilities, type Preferences } from '@ottlib/shared/catalog';
import { api, ApiError } from '../hooks/apiClient';
import { useCurrentProfile } from '../hooks/useProfile';
import { getProfileToken, setProfileToken } from '../hooks/profileSession';
import { useScanMovieRefresh } from '../hooks/useScanMovieRefresh';
import { useScanStatus } from '../hooks/useScanStatus';
import { useToast } from '../hooks/useToast';

export function scopeOf(c: Capabilities) {
  return JSON.stringify([c.installationId,c.dataEpoch,c.profileId,c.policyRevision]);
}

export function mayCache(c:Capabilities | null | undefined,profilePin?:boolean) {
  return !!c && profilePin===false && !c.features.accessPin && !c.features.restricted && !c.features.protectedMedia;
}

type Verified=Capabilities & {connection:number};

export function useCapabilities(monitor=false) {
  const profile = useCurrentProfile().data;
  const query = useQuery<Verified|null>({
    queryKey: ['capabilities', profile?.profile.id],
    refetchInterval:query=>monitor && (query.state.data?.features.kids || query.state.data?.features.protectedMedia)?15000:false,
    enabled: !!profile, staleTime: 30_000, refetchOnReconnect:'always', refetchOnWindowFocus:'always',
    retry: (n,e) => n < 1 && (!(e instanceof ApiError) || e.status >= 500),
    queryFn: async ({signal}):Promise<Verified|null> => {
      const connection=connectionGeneration();
      const response=await api('/api/capabilities',{signal},profile?.token).catch(error=>{
        if(error instanceof ApiError && error.status===404)return null;
        throw error;
      });
      if(response===null){if(!signal.aborted)clearSummaries();return null;}
      const result=capabilitiesSchema.parse(response);
      if(result.profileId!==profile?.profile.id) throw Error('Profile changed. Reload to continue.');
      // Single PIN-less profile fallback has no explicit session. Household APIs require one.
      if(profile && !profile.token && !profile.profile.hasPin && ['history','pairing','kids','markers'].some(key=>result.features[key])) {
        const selected=await api<{token:string}>('/api/profiles/'+result.profileId+'/select',{method:'POST',body:'{}',signal},null);
        if(!signal.aborted && !getProfileToken())setProfileToken(selected.token);
      }
      // Older capability responses omit accessPin. Unknown access policy
      // permits live reads only, even on a PIN-less profile.
      if(!result.features.accessPin) {
        const info=await api<{authRequired:boolean}>('/api/server-info',{signal,cache:'no-store'},profile?.token)
          .catch(()=>null);
        if(info?.authRequired!==false)result.features.accessPin=1;
      }
      if(!signal.aborted && !mayCache(result,profile?.profile.hasPin)) {
        clearSummaries();
      }
      return {...result,connection};
    }
  });
  const denied = query.error && (!(query.error instanceof TypeError) &&
    !(query.error instanceof ApiError && query.error.status>=500));
  useEffect(()=>{if(denied)clearSummaries();},[denied]);
  const caps = denied ? null : query.data;
  const scope = caps && scopeOf(caps);
  return { ...query, caps, scope, owner:profile?.profile.isOwner && caps?.permissions.canMaintain,
    cacheable:mayCache(caps,profile?.profile.hasPin), catalog:caps?.features.catalog===1 && (!!caps.features.restricted || (import.meta as ImportMeta & {env?:Record<string,string>}).env?.VITE_CATALOG !== 'off') };
}

export function useCatalog<T>(path:string,enabled=true,persist=false) {
  const client=useQueryClient();
  const {scope,catalog,cacheable,isError,errorUpdatedAt,caps,refetch:reconnect}=useCapabilities();
  const connection=useSyncExternalStore(subscribeConnection,connectionGeneration,connectionGeneration);
  const verified=connectionReady(caps?.connection,isError);
  const profile=useCurrentProfile().data;
  const feature=path.startsWith('/api/home')?'home':path.startsWith('/api/search')?'search':
    path.startsWith('/api/profiles/current/')?path.split('/')[4].split('?')[0]:'catalog';
  const active=!!scope && catalog && enabled && caps?.features[feature]===1;
  const durable=active && persist && cacheable && !path.includes('?q=') && !path.includes('&q=');
  const query=useQuery<T>({
    queryKey:catalogPageKey(scope,path,cacheable,connection,errorUpdatedAt),enabled:active && verified,staleTime:10_000,retry:false,refetchOnReconnect:'always',
    refetchInterval:path==='/api/home'?60_000:false,
    queryFn:async ({signal})=>{
      const data=await api<T>(path,{signal},profile?.token);
      if(connection!==connectionGeneration())throw Error('Connection changed');
      if(durable && scope && !signal.aborted && profile?.token===getProfileToken()) {
        const current=client.getQueryData<Capabilities|null>(['capabilities',profile?.profile.id]);
        if(current && scopeOf(current)===scope && mayCache(current,profile?.profile.hasPin))saveSummary(scope,path,data);
      }
      return data;
    }
  });
  const offline=!active || !verified || query.isPaused || query.isError ||
    (query.isPending && (connection>0 || errorUpdatedAt>0));
  const blocked=(offline && !cacheable) || (query.error instanceof ApiError && query.error.status<500);
  const [,refresh]=useReducer((n:number)=>n+1,0);
  const fallback=offline && !blocked && durable && scope ? scope : null;
  const cached=useMemo(()=>fallback?readSummaries(fallback).find(x=>x.path===path):undefined,[fallback,path,query.dataUpdatedAt]);
  const updated=cached && (cached.data as {revision:string}).revision===caps?.catalogueRevision?cached.time:0;
  const expires=path==='/api/home' && cached?Math.min(updated+maxAge,(cached.data as {expiresAtMs:number}).expiresAtMs):updated+maxAge;
  useEffect(()=>{
    if(!updated || expires<=Date.now())return;
    const timer=setTimeout(()=>refresh(),expires-Date.now()+1);
    return ()=>clearTimeout(timer);
  },[expires,updated]);
  const fresh=updated>0 && Date.now()<expires;
  const retry=async()=>{
    const check=await reconnect();
    // On a new connection the enabled transition starts the page request.
    if(verified && check.data && connectionReady(check.data.connection,check.isError) &&
      scopeOf(check.data)===scope && active)await query.refetch();
  };
  return {...query,active,refetch:offline?retry:query.refetch,
    data:offline?(fresh?cached?.data as T:undefined):query.data,
    refreshing:query.isFetching,offline,updated:offline?(fresh?updated:0):query.dataUpdatedAt};
}

export const personal='/api/profiles/current';
export const usePreferences=()=>useCatalog<Preferences>(personal+'/preferences');

export function useEdit() {
  const client=useQueryClient();
  const {show}=useToast();
  const {scope,catalog,isError}=useCapabilities();
  const token=useCurrentProfile().data?.token;
  return useMutation({
    networkMode:'always',
    mutationFn:async ({path,method,body}:{path:string;method:string;body?:unknown;after?:()=>void})=>{
      if(!scope || !catalog || isError || !onlineManager.isOnline() || token!==getProfileToken() ||
        scopeOf(await api<Capabilities>('/api/capabilities',{},token))!==scope || token!==getProfileToken())
        throw Error('Reconnect and verify your profile before editing.');
      return api(path,{method,body:JSON.stringify(body)},token);
    },
    onSuccess:(_,edit)=>{if(token===getProfileToken())edit.after?.();},
    onError:(error)=>show(error.message,'error'),
    onSettled:async ()=>{
      await Promise.all(['capabilities','catalog','movie','movies','home-rows'].map(key=>client.invalidateQueries({queryKey:[key]})));
    }
  });
}

export function useRefreshCatalog() {
  const client=useQueryClient();
  useScanMovieRefresh(useScanStatus().data?.status,()=>client.invalidateQueries({queryKey:['capabilities']}));
  const revision=useCapabilities().caps?.catalogueRevision;
  useEffect(()=>{if(revision) void client.invalidateQueries({queryKey:['catalog']});},[client,revision]);
}
