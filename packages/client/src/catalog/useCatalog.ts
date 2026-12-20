import { useEffect,useSyncExternalStore } from 'react';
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

export function useCapabilities(monitor=false) {
  const profile = useCurrentProfile().data;
  const query = useQuery<Capabilities|null>({
    queryKey: ['capabilities', profile?.profile.id],
    refetchInterval:query=>monitor && (query.state.data?.features.kids || query.state.data?.features.protectedMedia)?15000:false,
    enabled: !!profile, staleTime: 30_000, refetchOnWindowFocus:'always',
    retry: (n,e) => n < 1 && (!(e instanceof ApiError) || e.status >= 500),
    queryFn: async ({signal}):Promise<Capabilities|null> => {
      const response=await api('/api/capabilities',{signal},profile?.token).catch(error=>{
        if(error instanceof ApiError && error.status===404)return null;
        throw error;
      });
      if(response===null)return null;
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
        try {localStorage.removeItem(cacheKey);} catch { /* Storage unavailable. */ }
      }
      return result;
    }
  });
  const denied = query.error && (!(query.error instanceof TypeError) &&
    !(query.error instanceof ApiError && query.error.status>=500));
  const caps = denied ? null : query.data;
  const scope = caps && scopeOf(caps);
  return { ...query, caps, scope, owner:profile?.profile.isOwner && caps?.permissions.canMaintain,
    cacheable:mayCache(caps,profile?.profile.hasPin), catalog:caps?.features.catalog===1 && (!!caps.features.restricted || (import.meta as ImportMeta & {env?:Record<string,string>}).env?.VITE_CATALOG !== 'off') };
}

type Snapshot = { path:string; time:number; data:unknown };
const cacheKey = 'ottlib-summaries-v1';
export function summaries(raw:string|null,scope:string):Snapshot[] {
  try {
    const parsed=JSON.parse(raw ?? 'null');
    return parsed?.scope===scope && Array.isArray(parsed.items) ? parsed.items : [];
  } catch { return []; }
}
function read(scope:string) {
  try { return summaries(localStorage.getItem(cacheKey),scope); } catch { return []; }
}

const subscribe=(notify:()=>void)=>onlineManager.subscribe(notify);
const connected=()=>onlineManager.isOnline();

export function useCatalog<T>(path:string,enabled=true,persist=false) {
  const {scope,catalog,cacheable,isError,caps,refetch:reconnect}=useCapabilities();
  const profile=useCurrentProfile().data;
  const feature=path.startsWith('/api/home')?'home':path.startsWith('/api/search')?'search':
    path.startsWith('/api/profiles/current/')?path.split('/')[4].split('?')[0]:'catalog';
  const active=!!scope && catalog && enabled && caps?.features[feature]===1;
  const durable=active && persist && cacheable && !path.includes('?q=') && !path.includes('&q=');
  const query=useQuery<T>({
    queryKey:['catalog',scope,path,cacheable],enabled:active && !isError,staleTime:10_000,retry:false,
    queryFn:async ({signal})=>{
      const data=await api<T>(path,{signal},profile?.token);
      if(durable && scope && !signal.aborted && profile?.token===getProfileToken()) {
        try {
          const items=[{path,time:Date.now(),data},...read(scope).filter(x=>x.path!==path)].slice(0,12);
          const json=JSON.stringify({scope,items},(k,v)=>k.endsWith('Url')?null:k==='artwork'?{}:v);
          if(json.length<700_000) localStorage.setItem(cacheKey,json);
        } catch { /* Storage is optional. */ }
      }
      return data;
    }
  });
  const online=useSyncExternalStore(subscribe,connected,connected);
  const offline=!active || isError || query.isPaused || query.isError || !online;
  const blocked=(offline && !cacheable) || (query.error instanceof ApiError && query.error.status<500);
  const cached=durable && scope && !blocked && offline && !query.data ? read(scope).find(x=>x.path===path) : undefined;
  return {...query,refetch:isError || !active?reconnect:query.refetch,data:active && !blocked ? query.data ?? cached?.data as T|undefined : undefined,
    offline,updated:blocked?0:cached?.time ?? query.dataUpdatedAt};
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
