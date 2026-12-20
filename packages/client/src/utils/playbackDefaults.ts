import type { Preferences } from '@ottlib/shared/catalog';

type Defaults={preferences?:Preferences};

// null means the first read is pending. Older servers and failed reads use browser defaults.
export function playbackDefaults(initial:Defaults|null,enabled:boolean,query:{isPending:boolean;data?:Preferences}):Defaults|null {
  if(initial)return initial;
  if(enabled && query.isPending)return null;
  return {preferences:enabled?query.data:undefined};
}
